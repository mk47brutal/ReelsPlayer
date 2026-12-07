// motion.js — plays the slide transitions and object animations stored in a PowerPoint file.
// Transition and effect lists come from pptx-render.js (parseMotion); everything here is Web Animations.

const OPP = { l: "r", r: "l", u: "d", d: "u" };
const vec = (dir) => ({ x: (/r/.test(dir) ? 1 : 0) - (/l/.test(dir) ? 1 : 0), y: (/d/.test(dir) ? 1 : 0) - (/u/.test(dir) ? 1 : 0) });
const flipDir = (dir) => (dir || "").split("").map((c) => OPP[c] || c).join("");

/* ---- slide transitions ---- */
// Moves `incoming` over / in place of `outgoing`. `tr.dir` is the direction the picture moves.
export function playTransition(tr, outgoing, incoming, reverse) {
  const dir = reverse && !/^(in|out)$/.test(tr.dir || "") ? flipDir(tr.dir) : tr.dir || "";
  const v = vec(dir || "l");
  const o = { duration: tr.dur, easing: "ease-in-out", fill: "both" };
  const slide = (el, f, t) => el.animate([{ transform: f }, { transform: t }], o);
  const tx = (k) => `translate(${k * v.x * 100}%,${k * v.y * 100}%)`;
  const clip = (el, a, b) => el.animate([{ clipPath: a }, { clipPath: b }], o);
  const fade = () => incoming.animate([{ opacity: 0 }, { opacity: 1 }], o);
  const anims = [];
  const t = tr.type;
  const edge = (() => { // the side a wipe starts from
    const m = { l: "inset(0 0 0 100%)", r: "inset(0 100% 0 0)", u: "inset(100% 0 0 0)", d: "inset(0 0 100% 0)" };
    return m[(dir || "l")[0]] || m.l;
  })();
  if (t === "push") { anims.push(slide(incoming, tx(1), "none"), slide(outgoing, "none", tx(-1))); }
  else if (t === "cover") anims.push(slide(incoming, tx(1), "none"));
  else if (t === "pull") { incoming.style.zIndex = "0"; outgoing.style.zIndex = "1"; anims.push(slide(outgoing, "none", tx(-1))); }
  else if (t === "wipe") anims.push(clip(incoming, edge, "inset(0)"));
  else if (t === "split") {
    const hidden = (tr.orient || "") === "vert" ? "inset(0 50% 0 50%)" : "inset(50% 0 50% 0)";
    anims.push(clip(incoming, dir === "in" ? "inset(0 0 0 0)" : hidden, "inset(0)"));
  } else if (t === "circle" || t === "wheel" || t === "wedge" || t === "radial") anims.push(clip(incoming, "circle(0% at 50% 50%)", "circle(75% at 50% 50%)"));
  else if (t === "diamond") anims.push(clip(incoming, "polygon(50% 50%,50% 50%,50% 50%,50% 50%)", "polygon(50% -50%,150% 50%,50% 150%,-50% 50%)"));
  else if (t === "plus") anims.push(clip(incoming, "polygon(50% 50%,50% 50%,50% 50%,50% 50%)", "polygon(50% -50%,150% 50%,50% 150%,-50% 50%)"));
  else if (t === "zoom") anims.push(incoming.animate([{ transform: "scale(0.2)", opacity: 0 }, { transform: "none", opacity: 1 }], o));
  else if (t === "newsflash") anims.push(incoming.animate([{ transform: "scale(0.1) rotate(-540deg)", opacity: 0 }, { transform: "none", opacity: 1 }], o));
  else if (t === "flip" || t === "vortex" || t === "switch" || t === "gallery" || t === "prism" || t === "doors" || t === "ferris" || t === "conveyor" || t === "pan") {
    anims.push(slide(incoming, tx(1), "none"), slide(outgoing, "none", tx(-1)));
  } else if (t === "fade" && tr.thruBlk) {
    outgoing.animate([{ opacity: 1 }, { opacity: 0 }, { opacity: 0 }], { ...o, duration: tr.dur, offset: [0, 0.5, 1] });
    anims.push(incoming.animate([{ opacity: 0 }, { opacity: 0 }, { opacity: 1 }], { ...o, offset: [0, 0.5, 1] }));
  } else anims.push(fade()); // fade, dissolve, checker, blinds, randomBar, comb, strips, ripple, glitter, honeycomb, morph ...
  return Promise.all(anims.map((a) => a.finished.catch(() => {}))).then(() => anims.concat([]).forEach((a) => { try { a.cancel(); } catch (e) { /* ignore */ } }));
}

/* ---- object animations ---- */
const SUB = { 1: "u", 2: "r", 4: "d", 8: "l" }; // preset subtype: the side an object comes from

function keyframes(e, w, h) {
  const from = SUB[e.sub] || "d";
  const fx = from === "l" ? -w : from === "r" ? w : 0, fy = from === "u" ? -h : from === "d" ? h : 0;
  const inset = { u: "inset(0 0 100% 0)", r: "inset(0 0 0 100%)", d: "inset(100% 0 0 0)", l: "inset(0 100% 0 0)" }[from];
  const id = e.id;
  if (e.cls === "emph") {
    if (id === 8) return [{ transform: "rotate(0)" }, { transform: "rotate(360deg)" }];
    if (id === 6) return [{ transform: "scale(1)" }, { transform: "scale(1.5)" }, { transform: "scale(1)" }];
    return [{ transform: "scale(1)" }, { transform: "scale(1.08)" }, { transform: "scale(1)" }];
  }
  let k; // entrance direction (exit reverses it)
  if (id === 1) k = [{ opacity: 0 }, { opacity: 1 }];
  else if (id === 2 || id === 26) k = [{ transform: `translate(${fx}px,${fy}px)` }, { transform: "none" }];
  else if (id === 22) k = [{ clipPath: inset }, { clipPath: "inset(0)" }];
  else if (id === 16) k = [{ clipPath: "inset(50% 0 50% 0)" }, { clipPath: "inset(0)" }];
  else if (id === 53 || id === 23) k = e.sub === 32 ? [{ transform: "scale(2)", opacity: 0 }, { transform: "none", opacity: 1 }] : [{ transform: "scale(0)", opacity: 0 }, { transform: "none", opacity: 1 }];
  else if (id === 12) k = [{ transform: `translate(${fx / 8}px,${fy / 8}px)`, opacity: 0 }, { transform: "none", opacity: 1 }];
  else if (id === 18 || id === 3) k = [{ clipPath: "circle(0% at 50% 50%)" }, { clipPath: "circle(75% at 50% 50%)" }];
  else k = [{ opacity: 0 }, { opacity: 1 }];
  return e.cls === "exit" ? k.slice().reverse() : k;
}

export function createAnim(root, groups, slideW, slideH) {
  const gs = groups.map((g) => ({
    auto: g.auto,
    effects: g.effects.map((e) => {
      const shape = root.querySelector(`[data-spid="${e.spid}"]`);
      let targets = [];
      if (shape) targets = e.para != null ? [...shape.querySelectorAll(`.sl-p[data-pi="${e.para}"]`)] : [shape];
      return { ...e, targets };
    }).filter((e) => e.targets.length),
  })).filter((g) => g.effects.length);
  let done = 0, running = [], timer = 0;

  const show = (el, on) => { el.style.visibility = on ? "" : "hidden"; };
  const endOf = (e) => { if (e.cls === "entr") e.targets.forEach((t) => show(t, true)); else if (e.cls === "exit") e.targets.forEach((t) => show(t, false)); };
  function settle() { // fast-forward whatever is still playing
    clearTimeout(timer);
    running.forEach((a) => { try { a.cancel(); } catch (e) { /* ignore */ } });
    running = [];
  }
  function setState(k) {
    settle();
    for (const g of gs) for (const e of g.effects) if (e.cls === "entr") e.targets.forEach((t) => show(t, false));
    for (let i = 0; i < k && i < gs.length; i++) gs[i].effects.forEach(endOf);
    done = Math.min(k, gs.length);
  }
  function play(i) {
    const g = gs[i];
    let end = 0;
    for (const e of g.effects) {
      end = Math.max(end, e.delay + e.dur);
      for (const t of e.targets) {
        const dur = e.id === 1 && e.cls === "entr" ? 1 : e.dur;
        if (e.cls === "entr") show(t, true);
        const a = t.animate(keyframes(e, slideW, slideH), { duration: dur, delay: e.delay, easing: "ease-out", fill: "both" });
        running.push(a);
        a.finished.then(() => { if (!running.includes(a)) return; endOf(e); try { a.cancel(); } catch (x) { /* ignore */ } }).catch(() => {});
      }
    }
    return end;
  }
  const api = {
    total: gs.length,
    get done() { return done; },
    remaining: () => gs.length - done,
    hasAny: () => gs.length > 0,
    start() { setState(0); },
    next() {
      if (done >= gs.length) return 0;
      const prev = done; settle();
      for (let i = 0; i < prev; i++) gs[i].effects.forEach(endOf); // tidy anything the last step left mid-flight
      const ms = play(done++);
      return ms;
    },
    back() { if (done > 0) setState(done - 1); },
    all() { setState(gs.length); },
    // steps that start on their own (after / with previous) right when the slide appears
    runAuto(onStep) {
      const go = () => {
        if (done < gs.length && gs[done].auto) { const ms = api.next(); onStep && onStep(); timer = setTimeout(go, ms); }
      };
      go();
    },
    stop: settle,
  };
  setState(0);
  return api;
}
