import { HARM, HARM_LABEL, MIN_CONFIDENCE, STREAMS, STREAM_INFO } from "@/lib/rules";

export const metadata = { title: "How BinCheck scores a bin" };

export default function HowPage() {
  return (
    <article className="max-w-3xl space-y-8 leading-relaxed">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">How a bin gets its score</h1>
        <p className="text-muted">
          The AI only answers two questions about each item it sees: <em>what is it</em> and <em>which stream does it belong to</em>.
          Everything after that is plain, published arithmetic, so any resident can check why they got their grade.
        </p>
      </header>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">1. Five streams</h2>
        <p className="text-sm text-muted">
          Based on India&apos;s Solid Waste Management Rules, 2016 (segregation at source into wet, dry and domestic hazardous waste, with
          sanitary waste wrapped separately) and the E-Waste (Management) Rules, 2022.
        </p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {STREAMS.map((s) => (
            <li key={s} className="rounded-lg border border-line bg-card p-3 text-sm">
              <p className="font-medium" style={{ color: STREAM_INFO[s].color }}>
                {STREAM_INFO[s].name} · {STREAM_INFO[s].nameHi}
              </p>
              <p className="text-xs text-muted">{STREAM_INFO[s].bin}</p>
              <p className="mt-1">{STREAM_INFO[s].examples}.</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">2. Not every mistake is equal</h2>
        <p>
          A wrong item costs harm points by where it really belongs and which bin it was found in. A battery in the dry bin can
          start a fire in a sorting shed; a diaper in the dry bin means a waste picker handles it by hand.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="mb-2 text-left text-xs text-muted">Harm points: rows are where the item belongs, columns the bin it was found in.</caption>
            <thead>
              <tr>
                <th className="border-b border-line p-2 text-left font-medium">Belongs in ↓ / found in →</th>
                {STREAMS.map((s) => (
                  <th key={s} className="border-b border-line p-2 text-center font-medium">
                    {s}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {STREAMS.map((row) => (
                <tr key={row}>
                  <th className="border-b border-line p-2 text-left font-medium">{STREAM_INFO[row].name}</th>
                  {STREAMS.map((col) => {
                    const h = HARM[row][col];
                    return (
                      <td
                        key={col}
                        className={`border-b border-line p-2 text-center tabular-nums ${h === 3 ? "bg-red-50 font-semibold text-red-800" : h === 2 ? "bg-orange-50 text-orange-800" : ""}`}
                        title={h ? HARM_LABEL[h] : "Correct"}
                      >
                        {h === 0 ? "✓" : h}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm text-muted">3 = safety risk for waste workers or toxic leakage · 2 = spoils a whole load for composting or recycling · 1 = a nuisance sorting can still fix.</p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">3. The score</h2>
        <p className="rounded-lg bg-card p-4 font-mono text-sm">score = 100 × correct items ÷ (correct items + harm points of wrong items)</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Ten correct items and one battery in the dry bin: 100 × 10 ÷ (10 + 3) = <b>77</b>, and the grade is capped at <b>D</b> because a safety-risk item was found.</li>
          <li>Grades: A = 90+ with nothing wrong, B = 70+, C = 50+, D below 50 or any safety-risk item, F below 30.</li>
          <li>
            Items the model is less than {Math.round(MIN_CONFIDENCE * 100)}% sure about are shown with a dashed outline and <b>never counted</b>: a
            household is never marked down for something the camera could not see clearly.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">4. What the society sees</h2>
        <p>
          The dashboard tracks the <b>contamination rate</b>: the share of counted items found in the wrong bin. That is the number
          that decides whether a load can be composted or recycled, so it is the number we try to bring down week by week.
        </p>
      </section>
    </article>
  );
}
