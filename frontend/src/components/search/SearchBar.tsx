import { useState, useEffect, useRef, useCallback } from "react";
import { X, ChevronUp, ChevronDown } from "lucide-react";
import { Input } from "@/components/ui/Input";
import { IconButton } from "@/components/ui/IconButton";

interface MatchIndex {
  length: number;
  get: (index: number) => SearchMatch | undefined;
}

interface SearchBarProps {
  visible: boolean;
  onClose: () => void;
  text: string;
  onHighlight: (matches: SearchMatch[], currentIndex: number) => void;
  /** Large documents may index lazily. onHighlight then receives just the selected match. */
  indexMatches?: (text: string, query: string) => MatchIndex;
  onQueryChange?: (query: string) => void;
  /** For textarea: scroll to match by setting selection */
  onScrollTo?: (match: SearchMatch) => void;
}

export interface SearchMatch {
  start: number;
  end: number;
}

export function SearchBar({ visible, onClose, text, onHighlight, onQueryChange, onScrollTo, indexMatches }: SearchBarProps) {
  const [query, setQuery] = useState("");
  const [currentIndex, setCurrentIndex] = useState(0);
  const [matches, setMatches] = useState<SearchMatch[] | MatchIndex>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  const highlight = useCallback((items: SearchMatch[] | MatchIndex, index: number, navigate = true) => {
    const selected = Array.isArray(items) ? items[index] : items.get(index);
    if (Array.isArray(items)) onHighlight(items, index);
    else onHighlight(selected ? [selected] : [], selected ? 0 : -1);
    if (navigate && selected) onScrollTo?.(selected);
  }, [onHighlight, onScrollTo]);

  const search = useCallback(
    (q: string, navigate = false) => {
      if (!q.trim()) {
        setMatches([]);
        setCurrentIndex(0);
        onQueryChange?.("");
        onHighlight([], -1);
        return;
      }
      onQueryChange?.(q);
      if (indexMatches) {
        const found = indexMatches(text, q);
        setMatches(found);
        setCurrentIndex(0);
        highlight(found, 0, navigate);
        return;
      }
      const lowerText = text.toLowerCase();
      const lowerQuery = q.toLowerCase();
      const found: SearchMatch[] = [];
      let pos = 0;
      while (pos < lowerText.length) {
        const idx = lowerText.indexOf(lowerQuery, pos);
        if (idx === -1) break;
        found.push({ start: idx, end: idx + lowerQuery.length });
        pos = idx + 1;
      }
      setMatches(found);
      const newIdx = found.length > 0 ? 0 : -1;
      setCurrentIndex(Math.max(newIdx, 0));
      highlight(found, newIdx, navigate);
    },
    [text, onHighlight, onQueryChange, indexMatches, highlight]
  );

  useEffect(() => {
    if (visible) {
      navigatedRef.current = false;
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery("");
      setMatches([]);
      setCurrentIndex(0);
      navigatedRef.current = false;
      onQueryChange?.("");
      onHighlight([], -1);
    }
  }, [visible, onHighlight, onQueryChange]);

  useEffect(() => {
    search(query);
  }, [text, indexMatches]);

  const goNext = useCallback(() => {
    if (matches.length === 0) return;
    const next = (currentIndex + 1) % matches.length;
    setCurrentIndex(next);
    highlight(matches, next);
  }, [matches, currentIndex, highlight]);

  const goPrev = useCallback(() => {
    if (matches.length === 0) return;
    const prev = (currentIndex - 1 + matches.length) % matches.length;
    setCurrentIndex(prev);
    highlight(matches, prev);
  }, [matches, currentIndex, highlight]);

  const navigatedRef = useRef(false);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (!navigatedRef.current && matches.length > 0) {
          navigatedRef.current = true;
          highlight(matches, currentIndex);
        } else if (e.shiftKey) {
          goPrev();
        } else {
          goNext();
        }
      }
    },
    [onClose, goNext, goPrev, matches, currentIndex, highlight]
  );

  if (!visible) return null;

  return (
    <div className="flex items-center gap-1.5 px-2 py-1.5 bg-[var(--surface-0)] border-b border-[var(--line-soft)] shrink-0">
      <Input
        ref={inputRef}
        type="text"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        data-form-type="other"
        data-lpignore="true"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          navigatedRef.current = false;
          search(e.target.value);
        }}
        onKeyDown={handleKeyDown}
        placeholder="Search..."
        className="flex-1 text-xs min-w-0"
      />
      <span className={`text-[10px] text-[var(--text-muted)] shrink-0 text-center tabular-nums ${indexMatches ? "min-w-[48px]" : "w-[48px]"}`}>
        {matches.length > 0 ? `${currentIndex + 1}/${matches.length}` : query ? "0/0" : ""}
      </span>
      <IconButton
        onClick={() => { navigatedRef.current = true; goPrev(); inputRef.current?.focus(); }}
        disabled={matches.length === 0}
        size="sm"
        title="Previous (Shift+Enter)"
      >
        <ChevronUp size={14} />
      </IconButton>
      <IconButton
        onClick={() => { navigatedRef.current = true; goNext(); inputRef.current?.focus(); }}
        disabled={matches.length === 0}
        size="sm"
        title="Next (Enter)"
      >
        <ChevronDown size={14} />
      </IconButton>
      <IconButton
        onClick={onClose}
        size="sm"
        title="Close (Esc)"
      >
        <X size={14} />
      </IconButton>
    </div>
  );
}

/** Render text with highlighted search matches */
export function HighlightedText({
  text,
  matches,
  currentIndex,
}: {
  text: string;
  matches: SearchMatch[];
  currentIndex: number;
}) {
  if (matches.length === 0) return <>{text}</>;

  const segments: React.ReactNode[] = [];
  let lastEnd = 0;

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    if (m.start > lastEnd) {
      segments.push(text.slice(lastEnd, m.start));
    }
    const isCurrent = i === currentIndex;
    segments.push(
      <mark
        key={i}
        className={
          isCurrent
            ? "bg-[var(--state-warn)]/40 text-[var(--text-strong)] rounded-sm px-[1px]"
            : "bg-[var(--state-warn)]/22 text-[var(--text-normal)] rounded-sm px-[1px]"
        }
        {...(isCurrent ? { "data-current-match": "true" } : {})}
      >
        {text.slice(m.start, m.end)}
      </mark>
    );
    lastEnd = m.end;
  }
  if (lastEnd < text.length) {
    segments.push(text.slice(lastEnd));
  }
  return <>{segments}</>;
}
