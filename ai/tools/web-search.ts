import { z } from "zod";
import { tool } from "./tool";

export const webSearch = tool({
  description:
    "Search the web for code docs, current information, news, articles, and content. Use this when you need up-to-date information or facts from the internet. Performs real-time web searches and can scrape content from specific URLs.",
  inputSchema: z.object({
    query: z
      .string()
      .min(1)
      .max(500)
      .describe(
        "The web search query - be specific and clear about what you're looking for",
      ),
  }),
  async execute({ query }, { signal }): Promise<unknown> {
    const apiKey = process.env.EXA_API_KEY;
    if (!apiKey) throw new Error("EXA_API_KEY is not set");

    const response = await fetch("https://api.exa.ai/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey },
      body: JSON.stringify({
        query,
        type: "auto",
        numResults: 10,
        contents: { text: true, livecrawl: "fallback" },
      }),
      signal,
    });
    if (!response.ok) throw new Error(`Exa search failed (${response.status})`);
    return response.json();
  },
});
