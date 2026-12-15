import EmblaCarousel from "embla-carousel";
import Autoplay from "embla-carousel-autoplay";

// shadcn/ui Base Carousel controls, adapted for the build-time markup in DemoCarousel.tsx.
export function mountCarousel(root: HTMLElement) {
  const viewport = root.querySelector<HTMLElement>('[data-slot="carousel-content"]')!;
  const previous = root.querySelector<HTMLButtonElement>('[data-slot="carousel-previous"]')!;
  const next = root.querySelector<HTMLButtonElement>('[data-slot="carousel-next"]')!;
  const toggle = root.querySelector<HTMLButtonElement>('[data-slot="carousel-toggle"]')!;
  const count = root.querySelector<HTMLElement>(".demo-count")!;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const autoplay = Autoplay({ delay: 8000, playOnInit: false });
  const startIndex = Math.round(viewport.scrollLeft / viewport.clientWidth);
  viewport.scrollLeft = 0;
  root.dataset.enhanced = "";
  const api = EmblaCarousel(
    viewport,
    {
      loop: true,
      startIndex,
      breakpoints: { "(prefers-reduced-motion: reduce)": { duration: 0 } },
    },
    [autoplay],
  );
  const slides = api.slideNodes();
  let active: { preview: HTMLAnchorElement; player: HTMLIFrameElement } | undefined;
  let rotating = !reduced.matches && !root.matches(":focus-within");
  let visible = false;

  function updateRotation() {
    if (rotating && visible && !viewport.matches(":hover")) autoplay.play();
    else autoplay.stop();
    toggle.setAttribute("aria-label", rotating ? "Pause slideshow" : "Start slideshow");
    toggle.firstElementChild!.textContent = rotating ? "Ⅱ" : "▶";
    count.setAttribute("aria-live", rotating ? "off" : "polite");
  }

  function pause() {
    rotating = false;
    updateRotation();
  }

  function onSelect() {
    const index = api.selectedScrollSnap();
    if (active && !slides[index]?.contains(active.player)) {
      active.player.replaceWith(active.preview);
      active = undefined;
      toggle.disabled = false;
    }
    slides.forEach((slide, i) => {
      slide.inert = i !== index;
    });
    count.textContent = `${index + 1} / ${slides.length}`;
    previous.disabled = !api.canScrollPrev();
    next.disabled = !api.canScrollNext();
  }

  api
    .on("select", onSelect)
    .on("pointerDown", pause)
    .on("reInit", () => {
      onSelect();
      updateRotation();
    });
  onSelect();
  updateRotation();
  new IntersectionObserver(([entry]) => {
    visible = !!entry?.isIntersecting;
    updateRotation();
  }).observe(viewport);
  viewport.addEventListener("mouseenter", updateRotation);
  viewport.addEventListener("mouseleave", updateRotation);
  reduced.addEventListener("change", pause);
  root.addEventListener("focusin", (event) => {
    if (event.target !== toggle || toggle.matches(":focus-visible")) pause();
  });
  toggle.addEventListener("click", () => {
    rotating = !rotating;
    updateRotation();
  });
  previous.addEventListener("click", () => {
    pause();
    api.scrollPrev();
  });
  next.addEventListener("click", () => {
    pause();
    api.scrollNext();
  });
  root.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const button = event.key === "ArrowLeft" ? previous : next;
    button.focus({ preventScroll: true });
    button.click();
  });

  for (const preview of root.querySelectorAll<HTMLAnchorElement>("a[data-video]")) {
    preview.addEventListener("click", (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      pause();
      toggle.disabled = true;
      const player = document.createElement("iframe");
      player.className = "demo-player";
      player.title = preview.closest("article")!.getAttribute("aria-label")!;
      player.allow = "autoplay; fullscreen; picture-in-picture";
      player.referrerPolicy = "origin";
      player.src = `https://www.youtube-nocookie.com/embed/${preview.dataset.video}?autoplay=1&playsinline=1`;
      active = { preview, player };
      preview.replaceWith(player);
      player.focus({ preventScroll: true });
    });
  }
}
