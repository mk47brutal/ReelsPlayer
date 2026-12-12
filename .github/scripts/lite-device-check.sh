#!/bin/bash
# Walk ReelPlay Lite to the document folder picker on an emulator, printing what is on screen.
PKG=com.reelplay.reelslite
mkdir -p out
cat > /tmp/ui.py <<'PY'
import sys, re, xml.etree.ElementTree as ET
def nodes(path):
    try: root = ET.parse(path).getroot()
    except Exception as e: print("  (no screen dump:", e, ")"); return []
    out = []
    for n in root.iter("node"):
        t, d, b = n.get("text") or "", n.get("content-desc") or "", n.get("bounds") or ""
        if t or d: out.append((t, d, b, n.get("package") or ""))
    return out
if sys.argv[1] == "print":
    ns = nodes(sys.argv[2]); pk = sorted({p for *_, p in ns})
    print("  apps on screen:", ", ".join(pk))
    for t, d, b, p in ns: print(f"  [{p.split('.')[-1]}] text={t!r} desc={d!r} {b}")
else:  # find: print centre "x y" of first node whose text/desc matches
    want = [w.lower() for w in sys.argv[3:]]
    for t, d, b, p in nodes(sys.argv[2]):
        for w in want:
            if w == t.lower() or w == d.lower() or (len(w) > 4 and (w in t.lower() or w in d.lower())):
                x1, y1, x2, y2 = map(int, re.findall(r"\d+", b)); print((x1 + x2) // 2, (y1 + y2) // 2); sys.exit(0)
    sys.exit(1)
PY
shot() {
  sleep "${2:-3}"
  adb exec-out screencap -p > "out/$1.png"
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  adb pull /sdcard/ui.xml "out/$1.xml" >/dev/null 2>&1
  echo "=================== SCREEN: $1 ==================="
  # a small copy of the screenshot, printed into the log (artifacts can't always be downloaded)
  echo "IMG-BEGIN $1"; python3 -c "import sys,io,base64; from PIL import Image; im=Image.open(sys.argv[1]).convert('RGB'); im.thumbnail((300,700)); b=io.BytesIO(); im.save(b,'JPEG',quality=55); print(base64.b64encode(b.getvalue()).decode())" "out/$1.png"; echo "IMG-END $1"
  python3 /tmp/ui.py print "out/$1.xml"
}
tap() {  # tap <screen-name> <label> [other labels...]
  local s=$1; shift
  local xy; xy=$(python3 /tmp/ui.py find "out/$s.xml" "$@") || { echo ">>> could not find: $*"; return 1; }
  echo ">>> tap $* at $xy"; adb shell input tap $xy
}

adb install -r apk/*.apk || { echo "INSTALL FAILED"; exit 1; }
for p in READ_EXTERNAL_STORAGE READ_MEDIA_VIDEO READ_MEDIA_AUDIO READ_MEDIA_IMAGES; do adb shell pm grant $PKG android.permission.$p 2>/dev/null; done
printf '# Notes\n\nHello from the Lite device check.\n' > /tmp/notes.md
printf 'Plain text from the Lite device check.\n' > /tmp/readme.txt
adb shell mkdir -p /sdcard/Download/LiteDocs
adb push /tmp/notes.md /tmp/readme.txt /sdcard/Download/LiteDocs/ >/dev/null
adb logcat -c
# Wait for the home screen to settle, and dismiss a launcher ANR if one pops up, so the
# app actually comes to the foreground instead of sitting behind a system dialog.
adb shell input keyevent KEYCODE_HOME; sleep 3
for _ in 1 2 3; do
  if adb shell dumpsys window windows | grep -q "Application Not Responding\|aerr"; then
    adb shell "uiautomator dump /sdcard/anr.xml >/dev/null 2>&1; cat /sdcard/anr.xml" 2>/dev/null | grep -qi "wait" \
      && adb shell input tap $(adb shell "uiautomator dump /sdcard/anr.xml >/dev/null 2>&1" ; echo 540 1100)
    adb shell input keyevent KEYCODE_HOME; sleep 2
  fi
done
adb shell am force-stop $PKG; sleep 1
adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null
shot 01-start 15
# if the app isn't frontmost (a system ANR dialog stole focus), close dialogs and relaunch
if ! adb shell dumpsys window windows | grep -q "mCurrentFocus.*$PKG"; then
  adb shell input keyevent KEYCODE_BACK; sleep 1
  adb shell am start -n "$PKG/.MainActivity" >/dev/null 2>&1 || adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null
  sleep 6
fi
# a playing video keeps the screen "busy" for Android's UI reader: show the controls, then pause
read W H < <(adb shell wm size | grep -o "[0-9]*x[0-9]*" | tail -1 | tr x " ")
adb shell input tap $((W / 2)) $((H / 2)); sleep 1
adb shell input tap $((W / 2)) $((H / 2)); sleep 1
shot 01b-paused 2
tap 01b-paused "Library" && shot 02-library
tap 02-library "Documents" && shot 03-documents
tap 03-documents "Choose a folder" "Choose folder" && shot 04-after-choose 5
# the system folder picker: try to reach Download/LiteDocs and allow it
tap 04-after-choose "Download" "Downloads" && shot 05-picker-download
tap 05-picker-download "LiteDocs" && shot 06-picker-folder
tap 06-picker-folder "Use this folder" "USE THIS FOLDER" && shot 07-allow
tap 07-allow "Allow" "ALLOW" && shot 08-back-in-lite 5
tap 08-back-in-lite "Notes" && shot 09-reader 4

echo "=================== LOG (app, WebView, crashes, picker) ==================="
adb logcat -d > out/logcat-full.txt
grep -iE "reelslite|tauri|chromium|AndroidRuntime|FATAL|media_store|MediaStorePlugin|DocumentsUI|documentsui|not implemented|NotImplemented|OPEN_DOCUMENT|ActivityNotFound|Console" out/logcat-full.txt | tail -250
echo "=================== 'not implemented' anywhere in the log ==================="
grep -in "not implemented\|notimplemented\|unimplemented" out/logcat-full.txt | head -40 || true
