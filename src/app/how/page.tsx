import {
  HARM,
  STREAMS,
  STREAM_INFO,
  RULEBOOK_VERSION,
  MIN_CONFIDENCE,
} from "@/lib/rules";

export const metadata = { title: "BinCheck · Methodology" };

const SECTIONS = [
  { id: "plan", title: "The daily audit plan" },
  { id: "rulebook", title: "The rulebook" },
  { id: "scoring", title: "Scoring and uncertainty" },
  { id: "prevention", title: "Verified prevention" },
  { id: "limits", title: "Known limits" },
] as const;

function Section({
  index,
  id,
  title,
  children,
}: {
  index: number;
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24 border-t border-line py-12 first:border-t-0 first:pt-0">
      <p className="eyebrow num">{String(index).padStart(2, "0")}</p>
      <h2 className="display mt-2 text-4xl">{title}</h2>
      <div className="mt-6 space-y-5 text-[1.0625rem] leading-[1.7] text-foreground/90">
        {children}
      </div>
    </section>
  );
}

const Prose = ({ children }: { children: React.ReactNode }) => (
  <p className="max-w-[68ch]">{children}</p>
);

function Facts({ items }: { items: [string, string][] }) {
  return (
    <dl className="grid grid-cols-2 border-y border-line sm:grid-cols-4">
      {items.map(([k, v]) => (
        <div
          key={k}
          className="border-line px-5 py-4 first:pl-0 even:border-l sm:border-l sm:first:border-l-0 [&:nth-child(3)]:pl-0 sm:[&:nth-child(3)]:pl-5"
        >
          <dt className="eyebrow">{k}</dt>
          <dd className="num mt-1.5 text-xl">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function HowPage() {
  return (
    <div className="grid gap-x-16 lg:grid-cols-[13rem_minmax(0,1fr)]">
      {/* Contents rail */}
      <aside className="hidden lg:block">
        <nav className="sticky top-24" aria-label="On this page">
          <p className="eyebrow">On this page</p>
          <ol className="mt-4 space-y-1 border-l border-line">
            {SECTIONS.map((s, i) => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  className="-ml-px flex gap-3 border-l border-transparent py-1.5 pl-4 text-sm text-muted transition-colors hover:border-foreground hover:text-foreground"
                >
                  <span className="num text-xs">{String(i + 1).padStart(2, "0")}</span>
                  {s.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>
      </aside>

      <article className="min-w-0">
        <header className="border-b border-line pb-10">
          <p className="eyebrow">{RULEBOOK_VERSION}</p>
          <h1 className="mt-3 text-5xl sm:text-6xl">How BinCheck works</h1>
          <p className="mt-4 max-w-[60ch] text-lg text-muted">
            How households are chosen for inspection, how a photograph becomes a
            sorting decision, and how corrections are verified, with every
            weight and threshold stated.
          </p>
        </header>

        <div className="pt-12">
          <Section index={1} id="plan" title="The daily audit plan">
            <Prose>
              Each household&apos;s chance of a contaminated bin is estimated
              from a Beta(1,1) prior and its 20 most recent complete
              inspections. With <em>c</em> contaminated audits out of{" "}
              <em>n</em>, the posterior mean is (1+c)/(2+n). Priority also
              rewards uncertainty, overdue visits, recent safety risks and
              repeated contamination.
            </Prose>
            <pre className="num overflow-x-auto whitespace-pre-wrap rounded-md border border-line bg-card px-5 py-4 text-[0.875rem] leading-relaxed">
              priority = mean + 0.7·SD + 0.25·overdue + 0.15·recent_severe + 0.06·recent_contaminated
            </pre>
            <Facts
              items={[
                ["Prior", "Beta(1,1)"],
                ["History window", "20 audits"],
                ["Random share", "20%"],
                ["Look-ahead", "None"],
              ]}
            />
            <Prose>
              One in five daily slots (rounded up) is drawn at random from the
              whole roster using a date-seeded ordering, which keeps the
              contamination estimate unbiased. The highest remaining
              priorities fill the rest. Only history from before today is
              used. The replay compares equally sized selections on observed
              historical days with uniform random sampling.
            </Prose>
          </Section>

          <Section index={2} id="rulebook" title="The rulebook">
            <Prose>
              India&apos;s{" "}
              <a
                className="underline decoration-line-strong underline-offset-4 hover:decoration-foreground"
                href="https://www.pib.gov.in/PressReleasePage.aspx?PRID=2246814&lang=1&reg=1"
              >
                Solid Waste Management Rules, 2026
              </a>{" "}
              require four streams at source. Electronics follow a separate
              authorised handover. Local collection arrangements may differ.
            </Prose>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-left text-[0.9375rem]">
                <thead>
                  <tr className="eyebrow border-b border-line">
                    <th className="py-2.5 pr-4 font-normal">Stream</th>
                    <th className="py-2.5 pr-4 font-normal">What goes in</th>
                    <th className="py-2.5 font-normal">Where it goes</th>
                  </tr>
                </thead>
                <tbody>
                  {STREAMS.map((s) => (
                    <tr key={s} className="border-b border-line align-top">
                      <td className="whitespace-nowrap py-3.5 pr-6">
                        <span className="flex items-center gap-2.5 font-medium">
                          <span
                            className="h-2.5 w-2.5 rounded-[2px]"
                            style={{ background: STREAM_INFO[s].color }}
                          />
                          {STREAM_INFO[s].name}
                        </span>
                      </td>
                      <td className="py-3.5 pr-6 text-muted">{STREAM_INFO[s].examples}</td>
                      <td className="py-3.5">{STREAM_INFO[s].bin}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Prose>
              The vision model reports what it sees (object, location,
              material, handling needs and visible condition), and code maps
              those attributes to a destination. A focused second pass runs
              for suspected hazards, unclear material or condition, and empty
              detections. Disagreements go to a person.
            </Prose>
          </Section>

          <Section index={3} id="scoring" title="Scoring and uncertainty">
            <Prose>
              Each counted item earns harm points for being in the wrong bin:
              0 correct, 1 minor, 2 contamination, 3 safety. The score is
              100 × correct ÷ (correct + harm points).
            </Prose>
            <div className="overflow-x-auto">
              <table className="num w-full min-w-[36rem] text-[0.875rem]">
                <thead>
                  <tr className="eyebrow border-b border-line">
                    <th className="py-2.5 pr-4 text-left font-normal">Belongs in ↓ · found in →</th>
                    {STREAMS.map((s) => (
                      <th key={s} className="px-2 py-2.5 text-center font-normal">
                        {STREAM_INFO[s].name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {STREAMS.map((s) => (
                    <tr key={s} className="border-b border-line">
                      <th className="py-3 pr-4 text-left font-sans font-medium">
                        {STREAM_INFO[s].name}
                      </th>
                      {STREAMS.map((d) => {
                        const h = HARM[s][d];
                        return (
                          <td key={d} className="px-2 py-3 text-center">
                            <span
                              className={`inline-grid h-7 w-7 place-items-center rounded-sm ${h === 0 ? "text-muted" : h === 3 ? "bg-signal-soft text-signal" : h === 2 ? "bg-ochre-soft text-ochre" : "bg-background"}`}
                            >
                              {h}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Prose>
              No grade is given when the image is unusable, nothing can be
              counted, or detections are unresolved. Confidence below{" "}
              {MIN_CONFIDENCE * 100}% sends an item to review; that threshold
              is a heuristic and still needs empirical calibration.
            </Prose>
          </Section>

          <Section index={4} id="prevention" title="Verified prevention">
            <Prose>
              Residents can report a correction from a private link. A
              collector then confirms the item was moved, and explicitly
              attests that special-care items followed safe handover. That
              confirmation is human evidence. The photograph and review
              history stay attached to the original audit, and an unresolved
              alert stays visible until it is verified.
            </Prose>
          </Section>

          <Section index={5} id="limits" title="Known limits">
            <Prose>
              A photograph shows only the top layer of a bin. Visible-item
              contamination and confirmed diversions are not the same as
              contamination by weight, which is why the plan keeps a random
              audit share and supports periodic weighed audits. Timing
              metrics and head-to-head model benchmarks are reported on the
              Impact page.
            </Prose>
          </Section>
        </div>
      </article>
    </div>
  );
}
