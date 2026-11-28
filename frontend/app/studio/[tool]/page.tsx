import { StudioStandaloneShell } from "@/components/studio-standalone-shell";

type SearchParamValue = string | string[] | undefined;

function firstParam(value: SearchParamValue): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return null;
}

export default async function StudioStandalonePage({
  params,
  searchParams,
}: {
  params: Promise<{ tool: string }>;
  searchParams: Promise<Record<string, SearchParamValue>>;
}) {
  const { tool } = await params;
  const query = await searchParams;

  return (
    <StudioStandaloneShell
      rawToolSlug={tool}
      initialSymbol={firstParam(query.symbol)}
      initialQuery={firstParam(query.q)}
      initialTab={firstParam(query.tab)}
      initialId={firstParam(query.id)}
      initialPrompt={firstParam(query.prompt)}
      initialKind={firstParam(query.kind)}
      initialRatio={firstParam(query.ratio)}
      initialPosture={firstParam(query.posture)}
      initialMode={firstParam(query.mode)}
    />
  );
}
