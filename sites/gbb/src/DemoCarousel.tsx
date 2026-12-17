import type { ReactNode } from "react";

// Adapted from shadcn/ui Base Carousel for static HTML. See assets/carousel-license.txt.
// Embla attaches to these slots in carousel.ts without hydrating the page.
export function Carousel({ children }: { children: ReactNode }) {
  return (
    <section
      id="demo"
      className="demo"
      data-slot="carousel"
      aria-roledescription="carousel"
      aria-label="Sign-in demos"
    >
      <div className="demo-header">
        <p className="eyebrow">Sign-in demos</p>
        <div className="demo-controls">
          <button type="button" data-slot="carousel-toggle" aria-label="Pause slideshow">
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
              <path className="pause-icon" d="M4 3h4v14H4zM12 3h4v14h-4z" />
              <path className="play-icon" d="M5 2l13 8-13 8z" />
            </svg>
          </button>
          <CarouselPrevious />
          <span role="status" aria-live="off" className="demo-count" />
          <CarouselNext />
        </div>
      </div>
      <CarouselContent>{children}</CarouselContent>
      <p className="demo-note">
        Both demos use a simulated Grok Bot and test websites. Hosted sign-in and optional field
        sharing are experimental.
      </p>
    </section>
  );
}

function CarouselContent({ children }: { children: ReactNode }) {
  return (
    <div data-slot="carousel-content">
      <div className="demo-track">{children}</div>
    </div>
  );
}

export function CarouselItem({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article
      data-slot="carousel-item"
      className="setup-section"
      aria-roledescription="slide"
      aria-label={title}
    >
      {children}
    </article>
  );
}

function CarouselPrevious() {
  return (
    <button type="button" data-slot="carousel-previous" aria-label="Previous video">
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none">
        <path
          d="M17 10H3m6-6-6 6 6 6"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

function CarouselNext() {
  return (
    <button type="button" data-slot="carousel-next" aria-label="Next video">
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none">
        <path
          d="M3 10h14m-6-6 6 6-6 6"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}
