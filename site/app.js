// ReelPlay website motion. Three moments, all the same idea as the app: screens slide.
//  1. Hero: the phone swipes up through the video feed on its own.
//  2. Modes: scrolling slides the phone's screen sideways through Videos, Music, Photos, Documents,
//     holding on each one, while its description slides in beside it.
//  3. Themes: the row of phones drifts sideways as you scroll past.
// With "reduce motion" on, nothing moves and the sections are laid out as a normal page.
(() => {
  const root = document.documentElement;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const $ = (id) => document.getElementById(id);
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const smooth = (x) => x * x * (3 - 2 * x);

  // the bar gets a hairline once the page moves
  const bar = document.querySelector(".bar");
  const darkSection = document.getElementById("modes");
  const onBar = () => {
    bar.classList.toggle("scrolled", scrollY > 8);
    const r = darkSection.getBoundingClientRect(), h = bar.offsetHeight;
    bar.classList.toggle("dark", r.top <= h * 0.5 && r.bottom > h * 0.5);
  };
  addEventListener("scroll", onBar, { passive: true });
  onBar();

  // a still copy of each screen beside its description, for the layout without motion
  const stillShots = () => {
    const shots = [...document.querySelectorAll("#strip img")];
    document.querySelectorAll("#modesCopy .mode").forEach((el, k) => {
      if (!shots[k] || el.querySelector(".still-shot")) return;
      const img = shots[k].cloneNode();
      img.className = "still-shot";
      el.appendChild(img);
    });
  };
  // Phones and other touch screens get the clean stacked layout instead of the scroll-driven
  // slide. The pinned animation leans on viewport-height math, and a mobile browser's address
  // bar changes that height as it shows and hides mid-scroll, which jams the slide so only the
  // first screen (Videos) shows and everything after it piles up.
  const bigScreen = matchMedia("(min-width: 861px) and (pointer: fine)");
  if (reduce.matches || !bigScreen.matches) { root.classList.add("still"); stillShots(); return; }

  /* ---------- 1. hero feed ---------- */
  const feed = $("feed");
  const frames = feed.children.length - 1; // the last picture repeats the first, for a seamless loop
  let at = 0, feedTimer = 0, feedVisible = true;
  const swipe = () => {
    if (!feedVisible || document.hidden) return;
    at++;
    feed.classList.add("moving");
    feed.style.transform = `translateY(${-at * 100}%)`;
    if (at === frames) {
      feed.addEventListener("transitionend", () => {
        feed.classList.remove("moving");
        at = 0;
        feed.style.transform = "translateY(0)";
      }, { once: true });
    }
  };
  feedTimer = setInterval(swipe, 2600);
  new IntersectionObserver((es) => { feedVisible = es[0].isIntersecting; }).observe(feed);

  /* ---------- 2. modes ---------- */
  const modes = $("modes"), strip = $("strip"), copy = $("modesCopy");
  const items = [...copy.querySelectorAll(".mode")];
  const ticks = [...document.querySelectorAll(".ticks li")];
  const stripPhone = strip.closest(".phone");
  let shown = -1;
  copy.classList.add("moving-copy");
  const setMode = (i) => {
    if (i === shown) return;
    shown = i;
    items.forEach((el, k) => { el.classList.toggle("on", k === i); el.classList.toggle("past", k < i); });
    ticks.forEach((t, k) => t.classList.toggle("on", k === i));
  };

  /* ---------- 3. themes shelf ---------- */
  const shelf = $("shelf"), shelfWrap = shelf.parentElement;
  const wide = matchMedia("(min-width: 861px)");

  // everything that follows the scroll position is computed once per frame
  let ticking = false;
  const frame = () => {
    ticking = false;
    const vh = innerHeight;

    // modes: each screen holds still for most of its stretch and slides during the middle 34%
    const r = modes.getBoundingClientRect();
    const run = r.height - vh;
    const p = clamp(-r.top / run);
    const seg = p * (items.length - 1);
    const base = Math.min(items.length - 2, Math.floor(seg));
    const f = smooth(clamp((seg - base - 0.33) / 0.34));
    const pos = base + f;
    strip.style.transform = `translate3d(${-pos * 25}%,0,0)`;
    // the phone dips and leans a little while the screen is between two modes
    const between = Math.sin(Math.PI * f);
    stripPhone.style.transform = `scale(${1 - 0.035 * between}) rotate(${(f - 0.5) * between * -2.4}deg)`;
    setMode(Math.round(pos));

    // themes: the shelf drifts from right to left while the section crosses the screen
    if (wide.matches) {
      const s = shelfWrap.getBoundingClientRect();
      const q = clamp((vh - s.top) / (vh + s.height));
      const room = Math.max(0, shelf.scrollWidth - shelfWrap.clientWidth);
      shelf.style.transform = `translate3d(${(0.12 - q * 1.12) * room}px,0,0)`;
    } else {
      shelf.style.transform = "";
    }
  };
  const ask = () => { if (!ticking) { ticking = true; requestAnimationFrame(frame); } };
  addEventListener("scroll", ask, { passive: true });
  addEventListener("resize", ask);
  frame();

  // turning on "reduce motion" while the page is open stops everything
  reduce.addEventListener?.("change", (e) => {
    if (!e.matches) return;
    clearInterval(feedTimer);
    removeEventListener("scroll", ask);
    root.classList.add("still");
    stillShots();
    [feed, strip, stripPhone, shelf].forEach((el) => { el.style.transform = ""; });
  });
})();
