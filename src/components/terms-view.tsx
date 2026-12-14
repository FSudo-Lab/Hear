import type { TermsVersion } from "@/lib/types";
import { TERMS_DRAFT_NOTE } from "@/lib/terms";
import { fmtDate } from "@/lib/format";

export function TermsDocument({ terms }: { terms: TermsVersion }) {
  return (
    <article className="space-y-8">
      <p className="rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-muted-foreground">
        {TERMS_DRAFT_NOTE}
      </p>
      <p className="text-sm text-muted-foreground">
        Version {terms.version}
        {terms.publishedAt ? ` · Published ${fmtDate(terms.publishedAt)}` : ""}
        {terms.publishedByLabel ? ` · ${terms.publishedByLabel}` : ""}
      </p>
      {terms.sections.map((section) => (
        <section key={section.id} id={`terms-${section.id}`} className="space-y-2">
          <h2 className="text-lg font-bold">{section.title}</h2>
          {section.body.split(/\n\n+/).map((paragraph) => (
            <p key={paragraph.slice(0, 40)} className="text-sm leading-relaxed text-foreground">
              {paragraph}
            </p>
          ))}
        </section>
      ))}
    </article>
  );
}
