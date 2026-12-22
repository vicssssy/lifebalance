import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

// Measure the full text at its actual width, including wrapping and explicit newlines.
export function useThreeLineOverflow(content: ReactNode) {
  const measure = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const node = measure.current;
    if (!node) return;
    const check = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(node).lineHeight);
      setLong(node.scrollHeight > lineHeight * 3 + 1);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(node);
    return () => observer.disconnect();
  }, [content]);
  return { measure, long };
}
