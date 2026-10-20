// ModularAnswer: renders the modularize() plan EAGERLY (plain function, not
// a component — the caller (renderSettled) must get real nodes back so the
// footnote section can be computed AFTER renderBlocks populated the
// context's footnote state; deferring into a component rendered the
// section from an empty order and silently dropped it).
// Native ranges go through the SAME renderBlocks pipeline as ordinary
// markdown (so mermaid / artifact / ui fences inside them keep working);
// card ranges wrap their nodes in the shared ModuleCard chrome — embedded
// content renders natively inside the card body (R1 结构内嵌). Extracted
// standalone cards (stat/code/points, R2) use the module components; auto
// entries (B 通道) render through UiBlock so the bind resolver / live
// badge / freeze pipeline is reused verbatim.

import { Fragment } from 'react'
import type { ReactNode } from 'react'
import type * as Md from 'mdast'
import { CodeBlock } from './CodeBlock.tsx'
import type { MarkdownRenderContext } from './render.tsx'
import { renderBlocks, wrapBlockChildren } from './render.tsx'
import type { ModularPart } from './modularize.ts'
import { ModuleCard, MODULE_META, UiBlock } from './ui-block/UiBlock.tsx'
import { KeyPoints } from './ui-block/components.tsx'
import { StatModule } from './ui-block/StatModule.tsx'

function iconOf(module: string): string {
  return MODULE_META.get(module)?.icon ?? MODULE_META.get('text')?.icon ?? 'M4 6h16'
}

function positioned(nodes: readonly Md.RootContent[], salt: number): { node: Md.RootContent; key: number }[] {
  return nodes.map((node, index) => ({ node, key: salt * 1000 + index }))
}

function NativeRange({ nodes, context, salt }: {
  nodes: readonly Md.RootContent[]
  context: MarkdownRenderContext
  salt: number
}): ReactNode {
  return <Fragment>{wrapBlockChildren(renderBlocks(positioned(nodes, salt), context), false)}</Fragment>
}

/** Eagerly render the plan to node list (renderBlocks side effects land here). */
export function renderModularParts(parts: readonly ModularPart[], context: MarkdownRenderContext): ReactNode[] {
  return parts.map((part, index) => {
    switch (part.kind) {
      case 'native':
        return <NativeRange key={index} nodes={part.nodes} context={context} salt={index} />
      case 'text-card':
        return (
          <ModuleCard key={index} name={part.title} icon={iconOf('text')}>
            <NativeRange nodes={part.nodes} context={context} salt={index} />
          </ModuleCard>
        )
      case 'stat-card':
        return (
          <ModuleCard key={index} name="统计" icon={iconOf('stat')}>
            <StatModule
              views={['table', 'bar', 'pie']}
              defaultView="table"
              data={{ columns: part.columns, rows: part.rows }}
            />
          </ModuleCard>
        )
      case 'code-card':
        return (
          <ModuleCard key={index} name="代码" icon={iconOf('code')}>
            <CodeBlock
              code={part.code}
              lang={part.lang}
              copyLabel={context.codeLabels?.copyLabel}
              copiedLabel={context.codeLabels?.copiedLabel}
            />
          </ModuleCard>
        )
      case 'points-card':
        return (
          <ModuleCard key={index} name="要点" icon={iconOf('points')}>
            <KeyPoints points={part.points} />
          </ModuleCard>
        )
      case 'auto':
        return (
          <UiBlock
            key={index}
            code={JSON.stringify(part.entries)}
            dispatch={context.uiAction}
            bindResolver={context.bindResolver}
          />
        )
      default:
        return null
    }
  })
}
