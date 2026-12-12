import { useEffect, useState } from "react";

interface Search {
  query: string;
  rows: SavedRequest[];
  error?: string;
}

// Keep the palette and sidebar idle until the user actually searches.
export function useCollectionSearch(text: string, revision = 0) {
  const query = text.trim();
  const [result, setResult] = useState<Search>();
  useEffect(() => {
    setResult(undefined);
    if (!query) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const rows = await window.go.main.App.SearchRequests(query);
        if (active) setResult({ query, rows: rows ?? [] });
      } catch (err) {
        if (active) setResult({ query, rows: [], error: String(err) });
      }
    }, 140);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, revision]);

  return result?.query === query ? result : undefined;
}
