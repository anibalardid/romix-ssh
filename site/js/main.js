// RoMix marketing page — interactions and motion
(() => {
  "use strict";

  /* ---- the live thing: command palette ---------------------------------- */
  const palette = document.querySelector(".palette");
  if (palette) {
    const input = palette.querySelector(".palette__input");
    const items = [...palette.querySelectorAll(".palette__item")];
    const status = palette.querySelector(".palette__status");

    let active = -1;

    const setActive = (i) => {
      items.forEach((el, k) => el.setAttribute("aria-selected", k === i ? "true" : "false"));
      active = i;
    };

    const connect = (item) => {
      if (!item) return;
      const name = item.querySelector(".palette__name").textContent;
      const meta = item.querySelector(".palette__meta").textContent;
      status.textContent = "Connected to " + name + " · " + meta;
      input.value = name;
      items.forEach((el) => (el.hidden = true));
      setActive(-1);
    };

    input.addEventListener("input", () => {
      const q = input.value.trim().toLowerCase();
      items.forEach((el) => {
        const text = el.textContent.toLowerCase();
        el.hidden = q && !text.includes(q);
      });
      status.textContent = "";
      active = -1;
      items.forEach((el) => el.setAttribute("aria-selected", "false"));
    });

    input.addEventListener("keydown", (e) => {
      const visible = items.filter((el) => !el.hidden);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!visible.length) return;
        const delta = e.key === "ArrowDown" ? 1 : -1;
        active = active < 0 ? (e.key === "ArrowDown" ? 0 : visible.length - 1) : (active + delta + visible.length) % visible.length;
        visible.forEach((el, k) => el.setAttribute("aria-selected", k === active ? "true" : "false"));
      } else if (e.key === "Enter") {
        e.preventDefault();
        connect(visible[active] || visible[0]);
      } else if (e.key === "Escape") {
        input.value = "";
        input.dispatchEvent(new Event("input"));
        input.blur();
      }
    });

    items.forEach((item) => {
      item.addEventListener("click", () => connect(item));
    });

    input.addEventListener("focus", () => {
      items.forEach((el) => (el.hidden = false));
      status.textContent = "";
    });
  }

  /* ---- feature toggles --------------------------------------------------- */
  document.querySelectorAll(".switch-band").forEach((band) => {
    const sw = band.querySelector(".switch");
    if (!sw) return;
    const set = (on) => {
      band.classList.toggle("is-on", on);
      sw.setAttribute("aria-checked", on ? "true" : "false");
    };
    // initial state comes from aria-checked in the HTML
    set(sw.getAttribute("aria-checked") === "true");
    sw.addEventListener("click", () => {
      set(sw.getAttribute("aria-checked") !== "true");
    });
  });

  /* ---- reveals on scroll ------------------------------------------------- */
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          e.target.classList.add("is-in");
          io.unobserve(e.target);
        }
      }
    }, { rootMargin: "0px 0px -12% 0px", threshold: 0.1 });
    document.querySelectorAll("[data-reveal]").forEach((el) => io.observe(el));
  } else {
    document.querySelectorAll("[data-reveal]").forEach((el) => el.classList.add("is-in"));
  }

  /* ---- pause the hero crossfade when the tab is hidden ------------------- */
  const shots = document.querySelectorAll(".hero__shot");
  if (shots.length) {
    document.addEventListener("visibilitychange", () => {
      const state = document.hidden ? "paused" : "running";
      shots.forEach((s) => (s.style.animationPlayState = state));
    });
  }
})();
