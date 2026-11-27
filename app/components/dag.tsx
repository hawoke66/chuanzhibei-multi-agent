'use client';

import type { AgentId, AgentStatus } from '../copy';
import { AGENT_IDS } from '../copy';
import { StarDot } from './ui';

/* 第二章的协作图：把七个角色摆成北斗七星。
   斗身：天枢—调度官、天璇—调研员、天玑—文案官、天权—代码手；
   斗柄：玉衡—汇总官、开阳—质检官、摇光—修订官。
   走过的连线是流动光束，没走的是暗线；节点是发光星形。 */

const VIEW_W = 900;
const VIEW_H = 560;

const NODES: { id: AgentId; star: string; x: number; y: number; size: number; labelSide?: 'left' | 'right' | 'bottom' | 'top' }[] = [
  { id: 'dispatcher', star: '天枢', x: 606, y: 112, size: 30, labelSide: 'left' },
  { id: 'research', star: '天璇', x: 776, y: 92, size: 26, labelSide: 'right' },
  { id: 'writer', star: '天玑', x: 806, y: 252, size: 26 },
  { id: 'coder', star: '天权', x: 616, y: 258, size: 26 },
  { id: 'summarizer', star: '玉衡', x: 462, y: 306, size: 24 },
  { id: 'qc', star: '开阳', x: 308, y: 372, size: 24 },
  { id: 'reviser', star: '摇光', x: 152, y: 440, size: 24 },
];

// 斗身四条边 + 斗柄三节
const EDGES: [number, number][] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
  [3, 4],
  [4, 5],
  [5, 6],
];

function edgePoints(from: { x: number; y: number }, to: { x: number; y: number }, gap: number) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  return {
    x1: from.x + ux * gap,
    y1: from.y + uy * gap,
    x2: to.x - ux * gap,
    y2: to.y - uy * gap,
  };
}

export default function AgentDag({
  t,
  agentLabel,
  statusLabel,
  agentStatus,
}: {
  t: (key: string) => string;
  agentLabel: (id: AgentId) => string;
  statusLabel: (status: AgentStatus) => string;
  agentStatus: Record<AgentId, { status: AgentStatus; detail: string }>;
}) {
  const reached = (id: AgentId) => {
    const status = agentStatus[id].status;
    return status === 'running' || status === 'done';
  };
  const starColor = (id: AgentId) => {
    const status = agentStatus[id].status;
    if (status === 'failed') return '#e09393';
    if (status === 'interrupted') return '#dbc092';
    return reached(id) ? '#f3f0ff' : '#68718b';
  };

  return (
    <div className="flex flex-col">
      <ol className="order-2 mt-2 grid grid-cols-2 gap-x-3 gap-y-2 sm:hidden">
        {AGENT_IDS.map((id) => {
          const state = agentStatus[id];
          const inactive = state.status === 'inactive';
          return (
            <li key={id} className="flex min-w-0 items-center gap-1.5" data-node={id} data-status={state.status}>
              <StarDot state={state.status} size={11} />
              <div className={`caption-5 min-w-0 ${inactive ? 'text-ink-3' : 'text-ink-2'}`}>
                <span className="block leading-tight">{agentLabel(id)}</span>
                <span className="block leading-tight text-ink-3">{statusLabel(state.status)}</span>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="relative mx-auto mt-1 aspect-[900/560] w-full max-w-[740px]">
        <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} className="absolute inset-0 h-full w-full" aria-hidden="true">
          <defs>
            <linearGradient id="beam-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#a99bf5" stopOpacity="0.2" />
              <stop offset="45%" stopColor="#d7d0ff" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#a99bf5" stopOpacity="0.3" />
            </linearGradient>
          </defs>
          {EDGES.map(([from, to], index) => {
            const point = edgePoints(NODES[from], NODES[to], 34);
            const fromId = NODES[from].id;
            const toId = NODES[to].id;
            const active = reached(fromId) && reached(toId);
            const live = active && (agentStatus[fromId].status === 'running' || agentStatus[toId].status === 'running');
            return (
              <path
                key={`${from}-${to}`}
                d={`M ${point.x1} ${point.y1} L ${point.x2} ${point.y2}`}
                fill="none"
                stroke={active ? 'url(#beam-gradient)' : 'rgba(167, 176, 200, 0.16)'}
                strokeWidth={active ? 2.2 : 1.4}
                strokeLinecap="round"
                className={live ? 'beam-flow' : undefined}
                style={{ animationDelay: `${index * 130}ms` }}
              />
            );
          })}
          {NODES.map((node) => (
            <g key={node.id} className="sm:hidden" transform={`translate(${node.x}, ${node.y})`}>
              {reached(node.id) && <circle r={25} fill={starColor(node.id)} opacity="0.1" />}
              <path d="M0 -16Q2 -2 16 0 2 2 0 16 -2 2 -16 0 -2 -2 0 -16Z" fill={starColor(node.id)} />
            </g>
          ))}
        </svg>

        {NODES.map((node, index) => {
          const state = agentStatus[node.id];
          const inactive = state.status === 'inactive';
          // 文字挂在星星外侧，星星之间只连线，避免线压字
          const side = node.labelSide ?? 'bottom';
          const labelClass =
            side === 'left'
              ? 'absolute right-full top-1/2 mr-3 -translate-y-1/2 text-right'
              : side === 'right'
                ? 'absolute left-full top-1/2 ml-3 -translate-y-1/2 text-left'
                : side === 'top'
                  ? 'absolute bottom-full left-1/2 mb-1 -translate-x-1/2 text-center'
                  : 'absolute left-1/2 top-full mt-1 -translate-x-1/2 text-center';
          return (
            <div
              key={node.id}
              className={`absolute hidden -translate-x-1/2 -translate-y-1/2 sm:block ${inactive ? 'opacity-45' : ''}`}
              style={{ left: `${(node.x / VIEW_W) * 100}%`, top: `${(node.y / VIEW_H) * 100}%` }}
              data-node={node.id}
              data-status={state.status}
            >
              <div
                className={`relative flex items-center justify-center ${state.status === 'running' ? 'star-node' : ''}`}
                style={{
                  width: node.size * 2.2,
                  height: node.size * 2.2,
                  animationDuration: `${(2.6 + index * 0.43).toFixed(2)}s`,
                  animationDelay: `-${(index * 0.71).toFixed(2)}s`,
                }}
              >
                <span
                  aria-hidden="true"
                  className="absolute rounded-full"
                  style={{
                    width: node.size * 1.9,
                    height: node.size * 1.9,
                    background:
                      state.status === 'running'
                        ? 'radial-gradient(circle, rgba(255,255,255,0.55) 0%, rgba(169,155,245,0.32) 34%, transparent 68%)'
                        : state.status === 'done'
                          ? 'radial-gradient(circle, rgba(255,255,255,0.42) 0%, rgba(169,155,245,0.22) 34%, transparent 68%)'
                          : 'none',
                  }}
                />
                <svg
                  viewBox="0 0 24 24"
                  width={node.size}
                  height={node.size}
                  aria-hidden="true"
                  className="relative"
                  style={{ opacity: inactive ? 0.5 : 1 }}
                >
                  <path
                    d="M12 0c.5 7.4 4.6 11.5 12 12-7.4.5-11.5 4.6-12 12-.5-7.4-4.6-11.5-12-12C7.4 11.5 11.5 7.4 12 0Z"
                    fill={starColor(node.id)}
                  />
                </svg>
              </div>
              <div className={labelClass}>
                <p className="caption-5 whitespace-nowrap font-mono text-ink-3">{node.star}</p>
                <p className="title-4 whitespace-nowrap text-ink">{agentLabel(node.id)}</p>
                <p className="caption-5 whitespace-nowrap text-ink-3">
                  {inactive ? t('expertInactive') : statusLabel(state.status)}
                </p>
              </div>
            </div>
          );
        })}
      </div>
      <p className="caption-5 mt-1 hidden text-center text-ink-3 sm:block">{t('expertFlowCaption')}</p>
    </div>
  );
}
