import Image from "next/image";

const features = [
  {
    art: "reference",
    title: "Start with a sketch",
    text: "Add a reference in project chat. Tell Bloom what to keep and what to change.",
  },
  {
    art: "edit",
    title: "Edit on the page",
    text: "Click a headline in the preview to rewrite it, change its font or try a different color.",
  },
  {
    art: "restore",
    title: "Revisit any version",
    text: "Inspect the source in Files. If you liked an earlier build better, restore it in Versions.",
  },
];

export function Capabilities() {
  return (
    <section
      id="features"
      aria-label="Bloom features"
      className="scroll-mt-5 bg-accent/50 py-10 lg:py-18"
    >
      <div className="mx-auto grid w-full max-w-7xl gap-8 px-6 md:grid-cols-3 md:gap-12 lg:gap-20 lg:px-8">
        {features.map(({ art, title, text }) => (
          <article key={title} className="flex items-start gap-4 md:block">
            <Image
              src={`/art/${art}.svg`}
              alt=""
              width={42}
              height={32}
              unoptimized
              className="w-14 shrink-0 md:mb-5 md:-ml-1 md:w-20"
            />
            <div>
              <h3 className="text-xl font-medium tracking-tight lg:text-3xl">
                {title}
              </h3>
              <p className="mt-1.5 max-w-md text-base text-pretty text-muted-foreground md:mt-2.5 lg:text-lg">
                {text}
              </p>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
