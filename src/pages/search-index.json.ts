import type { APIRoute } from "astro";
import { getAllApps } from "../lib/catalog";

export const GET: APIRoute = () => {
  const apps = getAllApps();
  const payload = apps.map((app) => {
    const cliText = app.cli
      ? [
          app.cli.binary,
          ...app.cli.examples.map((e) => `${e.description} ${e.command}`),
          ...app.cli.subcommands.map((s) => `${s.name} ${s.description}`),
          ...app.cli.options.map((o) => `${o.flags.join(" ")} ${o.description}`),
        ].join(" ")
      : "";

    return {
      url: `/app/${app.slug}`,
      title: `${app.name}${app.cli ? ` ($ ${app.cli.binary})` : ""}`,
      summary: app.taglineZh,
      keywords: [
        app.name,
        ...app.officialNames,
        app.slug,
        app.taglineZh,
        app.summaryZh,
        ...app.tags,
        cliText,
      ]
        .join(" ")
        .toLowerCase(),
    };
  });

  return new Response(JSON.stringify(payload), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
    },
  });
};
