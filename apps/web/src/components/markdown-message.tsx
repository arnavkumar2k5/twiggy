'use client';

import { Fragment, useMemo, type ReactNode } from 'react';
import { parseMarkdownBlocks, type MarkdownInlineNode } from '@/lib/markdown';

function renderInlines(nodes: MarkdownInlineNode[], keyPrefix: string): ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case 'text':
        return <Fragment key={key}>{node.value}</Fragment>;
      case 'break':
        return <br key={key} />;
      case 'code':
        return (
          <code
            key={key}
            className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[12px] text-ink"
          >
            {node.value}
          </code>
        );
      case 'strong':
        return (
          <strong key={key} className="font-semibold text-ink">
            {renderInlines(node.children, key)}
          </strong>
        );
      case 'em':
        return (
          <em key={key} className="italic">
            {renderInlines(node.children, key)}
          </em>
        );
    }
  });
}

export function MarkdownMessage({ content }: { content: string }) {
  const blocks = useMemo(() => parseMarkdownBlocks(content), [content]);

  return (
    <div className="space-y-2.5 leading-relaxed">
      {blocks.map((block, idx) => {
        const key = `block-${idx}`;
        if (block.type === 'paragraph') {
          return <p key={key}>{renderInlines(block.inlines, key)}</p>;
        }
        if (block.type === 'unordered_list') {
          return (
            <ul key={key} className="list-disc space-y-1 pl-5">
              {block.items.map((item, itemIdx) => (
                <li key={`${key}-item-${itemIdx}`}>
                  {renderInlines(item, `${key}-item-${itemIdx}`)}
                </li>
              ))}
            </ul>
          );
        }
        return (
          <ol key={key} start={block.start} className="list-decimal space-y-1 pl-5">
            {block.items.map((item, itemIdx) => (
              <li key={`${key}-item-${itemIdx}`}>
                {renderInlines(item, `${key}-item-${itemIdx}`)}
              </li>
            ))}
          </ol>
        );
      })}
    </div>
  );
}
