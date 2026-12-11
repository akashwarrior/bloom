import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { GENERATION_COST, PLANS } from "@/lib/billing";

const questions = [
  [
    "What can I build without writing code?",
    "Try a dashboard that tracks expenses, a portfolio for your studio or a shop with a filterable catalog. Describe what a visitor should be able to do, then try it in the live preview.",
  ],
  [
    "How do I start a project?",
    "Sign up or log in, then describe your idea on the home screen. You can also choose a starting prompt in your workspace.",
  ],
  [
    "Can I build from a screenshot?",
    "Yes. Add a screenshot, photo or sketch in your project chat and tell Bloom what to keep or change. You can also attach a text or Markdown brief on the home screen.",
  ],
  [
    "What counts as a credit?",
    `Each completed generation uses ${GENERATION_COST} credit. A first build and two follow-up generations use three credits. The free plan tops up your balance to ${PLANS.FREE.monthlyCredits} each month.`,
  ],
  [
    "Can I undo a change or inspect the code?",
    "Open Versions to preview and restore an earlier build. In Files, you can read the source behind your project.",
  ],
];

export function Questions() {
  return (
    <section
      id="faq"
      className="mx-auto grid w-full max-w-7xl scroll-mt-5 gap-6 border-t px-6 py-16 lg:grid-cols-5 lg:gap-16 lg:px-8 lg:py-25"
    >
      <h2 className="text-display lowercase lg:col-span-2 lg:pt-4">
        Common <br className="hidden lg:block" />
        questions
      </h2>
      <Accordion className="lg:col-span-3">
        {questions.map(([question, answer]) => (
          <AccordionItem key={question} value={question} className="border-b">
            <AccordionTrigger className="py-5 text-lg leading-snug tracking-tight lg:py-6 lg:text-xl">
              {question}
            </AccordionTrigger>
            <AccordionContent>
              <p className="max-w-prose pr-7 pb-4 text-base leading-relaxed text-pretty text-muted-foreground lg:text-lg">
                {answer}
              </p>
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  );
}
