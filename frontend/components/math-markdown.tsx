"use client";

import React, { memo } from "react";
import "katex/contrib/mhchem";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { ChatDiagramBlock, extractDiagramFromPreChildren } from "@/components/diagrams/ChatDiagramBlock";
import { normalizeMathMarkdown } from "@/lib/math-markdown";

export { normalizeMathMarkdown } from "@/lib/math-markdown";

const remarkPlugins = [remarkGfm, remarkMath];
const rehypePlugins: NonNullable<React.ComponentProps<typeof ReactMarkdown>["rehypePlugins"]> = [
  [rehypeKatex, { throwOnError: false, strict: "ignore", errorColor: "#8b5cf6" }],
];

type MathMarkdownProps = {
  content: string;
  className?: string;
  inline?: boolean;
};

export const MathMarkdown = memo(function MathMarkdown({
  content,
  className = "",
  inline = false,
}: MathMarkdownProps) {
  if (!content) return null;
  const normalized = normalizeMathMarkdown(content);

  if (inline) {
    return (
      <span className={`math-markdown is-inline ${className}`.trim()}>
        <ReactMarkdown
          remarkPlugins={remarkPlugins}
          rehypePlugins={rehypePlugins}
          components={{
            p: ({ children }) => <>{children}</>,
          }}
        >
          {normalized}
        </ReactMarkdown>
      </span>
    );
  }

  return (
    <div className={`math-markdown ${className}`.trim()}>
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={{
          p: ({ children }) => <p className="math-markdown-p">{children}</p>,
          pre: ({ children }) => {
            const diagram = extractDiagramFromPreChildren(children);
            if (diagram) {
              return <ChatDiagramBlock kind={diagram.kind} source={diagram.source} compact />;
            }
            return <pre>{children}</pre>;
          },
        }}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
});

