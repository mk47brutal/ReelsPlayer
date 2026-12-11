// Adds release signing to the Android project that `tauri android init` generates for Lite.
// The key and passwords come from environment variables at build time; nothing is stored in the repo.
// Same block the main app keeps in its committed src-tauri/gen/android/app/build.gradle.kts.
import fs from "node:fs";

const file = "src-tauri/gen/android/app/build.gradle.kts";
let s = fs.readFileSync(file, "utf8");
if (s.includes('signingConfigs.findByName("release")')) {
  console.log("Signing already set up");
  process.exit(0);
}
const block = `    // Release signing comes from environment variables, so no key or password is stored in the repo.
    val releaseKeystore = System.getenv("ANDROID_KEYSTORE_PATH")
    if (!releaseKeystore.isNullOrEmpty()) {
        signingConfigs {
            create("release") {
                storeFile = file(releaseKeystore)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }
`;
const types = /^([ \t]*)buildTypes\s*\{/m;
const release = /getByName\("release"\)\s*\{/;
if (!types.test(s) || !release.test(s)) {
  console.error("build.gradle.kts doesn't look like the Tauri template; can't add signing");
  process.exit(1);
}
s = s.replace(types, (m) => block + m);
s = s.replace(release, (m) => m + '\n            signingConfig = signingConfigs.findByName("release")');
fs.writeFileSync(file, s);
console.log("Release signing added to " + file);
