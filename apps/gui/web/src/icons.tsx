import type { ReactNode } from 'react';

type IconProps = { size?: number };

function make(name: string, body: ReactNode, defaultSize = 18) {
  return function Icon({ size = defaultSize }: IconProps) {
    return (
      <svg data-icon={name} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        {body}
      </svg>
    );
  };
}

export const InfoIcon = make('info', <><circle cx="12" cy="12" r="9" /><path d="M12 11v6" /><circle cx="12" cy="7.5" r="1.2" fill="currentColor" /></>);
export const HomeIcon = make('home', <path d="M4 11l8-7 8 7v9h-5.5v-6h-5v6H4z" />);
export const ChatIcon = make('chat', <path d="M4 5h16v11H9l-5 4z" />);
export const ChangesIcon = make('changes', <><path d="M12 4v8M8 8h8" /><path d="M8 18h8" /><rect x="3.5" y="1.5" width="17" height="21" rx="2" /></>);
export const ViewsIcon = make('views', <><path d="M12 3l9 5-9 5-9-5z" /><path d="M3 12l9 5 9-5" /><path d="M3 16l9 5 9-5" /></>);
export const TreeIcon = make('tree', <><path d="M5 3v15h6M5 9h6" /><path d="M14 9h6M14 18h6M8 3h12" /></>);
export const HistoryIcon = make('history', <><path d="M4 12a8 8 0 1 0 2.5-5.8" /><path d="M4 4v4h4" /><path d="M12 8v4l3 2" /></>);
export const SunIcon = make('sun', <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5" /></>);
export const MoonIcon = make('moon', <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />);
export const CloseIcon = make('close', <path d="M6 6l12 12M18 6L6 18" />);
export const PinIcon = make('pin', <><path d="M9 3h6l-1 6 3 3H7l3-3z" /><path d="M12 12v9" /></>);
export const ChevronDownIcon = make('chevron-down', <path d="M6 9l6 6 6-6" />);
export const ChevronRightIcon = make('chevron-right', <path d="M9 6l6 6-6 6" />);
export const PlayIcon = make('play', <path d="M8 5l11 7-11 7z" />);
export const WarnIcon = make('warn', <><path d="M12 3l10 18H2z" /><path d="M12 10v5" /><circle cx="12" cy="18" r="0.8" fill="currentColor" /></>);
export const EditIcon = make('edit', <><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></>);
export const UndoIcon = make('undo', <><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></>);
export const CheckIcon = make('check', <path d="M5 12.5l4.5 4.5L19 7" />);
export const LinkIcon = make('link', <><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>);
export const QuoteIcon = make('quote', <><path d="M5 18V11a5 5 0 0 1 5-5" /><path d="M5 12h5v6H5z" /><path d="M14 18V11a5 5 0 0 1 5-5" /><path d="M14 12h5v6h-5z" /></>);
export const TableIcon = make('table', <><rect x="3" y="4" width="18" height="16" rx="1" /><path d="M3 10h18M3 15h18M9 4v16" /></>);
export const ListIcon = make('list', <path d="M4 7h16M4 12h16M4 17h16" />);
// Lista com marcadores (ferramenta de formatação); ListIcon, sem marcadores, é o Sumário.
export const BulletListIcon = make('bullet-list', <><path d="M10 7h10M10 12h10M10 17h10" /><circle cx="5" cy="7" r="1.2" fill="currentColor" /><circle cx="5" cy="12" r="1.2" fill="currentColor" /><circle cx="5" cy="17" r="1.2" fill="currentColor" /></>);
export const MoreIcon = make('more', <><circle cx="5" cy="12" r="1.6" fill="currentColor" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /><circle cx="19" cy="12" r="1.6" fill="currentColor" /></>);
export const PlusIcon = make('plus', <path d="M12 5v14M5 12h14" />);
export const TrashIcon = make('trash', <><path d="M4 7h16M9.5 7V4.5h5V7M6 7l1 13h10l1-13" /><path d="M10 11v6M14 11v6" /></>);
// uma volta com a etapa marcada
export const LifeIcon = make('life', <><path d="M20 12a8 8 0 1 1-2.6-5.9" /><path d="M20.5 3.5v4h-4" /><circle cx="12" cy="12" r="2.2" fill="currentColor" /></>);
export const OpenIcon = make('open', <path d="M3 19V5h6l2 3h8v3M3 19l3.5-8H22l-3.5 8z" />);
export const DownloadIcon = make('download', <><path d="M12 4v11M7.5 10.5L12 15l4.5-4.5" /><path d="M4 16v4h16v-4" /></>);
export const SendIcon = make('send', <><path d="M3 4l18 8-18 8 2.4-8z" /><path d="M5.4 12H13" /></>);

// a barra do diagrama
export const FlowIcon = make('flow', <><circle cx="5" cy="18" r="2.5" /><circle cx="19" cy="6" r="2.5" /><path d="M7.5 18H12a3 3 0 0 0 3-3V9a3 3 0 0 1 1.5-2.6" strokeDasharray="3 2.6" /></>);
export const LabelIcon = make('label', <><path d="M3 12V4h8l10 10-7.5 7.5z" /><circle cx="7.5" cy="8.5" r="1.2" fill="currentColor" /></>);
export const LegendIcon = make('legend', <><rect x="3.5" y="4" width="4" height="4" /><rect x="3.5" y="10" width="4" height="4" /><rect x="3.5" y="16" width="4" height="4" /><path d="M11 6h9.5M11 12h9.5M11 18h9.5" /></>);
export const MatrixIcon = make('matrix', <><rect x="3" y="3" width="18" height="18" rx="1" /><path d="M9 3v18M15 3v18M3 9h18M3 15h18" /><path d="M9 9h6v6H9z" fill="currentColor" /></>);
export const GroupIcon = make('group', <><rect x="3" y="4" width="18" height="16" rx="1.5" strokeDasharray="3 2.4" /><rect x="6.5" y="9" width="4.5" height="6" /><rect x="13" y="9" width="4.5" height="6" /></>);
export const ExportIcon = make('export', <><path d="M12 15V4M7.5 8.5L12 4l4.5 4.5" /><path d="M4 15v5h16v-5" /></>);
export const PresentIcon = make('present', <><rect x="3" y="4" width="18" height="12" rx="1.5" /><path d="M12 16v4M8 20.5h8" /><path d="M10.3 7.6l4 2.4-4 2.4z" fill="currentColor" /></>);

// Anel com um ponto âmbar: a lente (anel) sobre o elemento escolhido (ponto, cor de seleção).
export function ArchlensMark({ size = 22 }: IconProps) {
  return (
    <svg data-mark="archlens" width={size} height={size} viewBox="0 0 22 22" aria-hidden="true" focusable="false">
      <circle cx="11" cy="11" r="9" fill="none" stroke="currentColor" strokeWidth={2} />
      <circle cx="13.5" cy="8.5" r="3.6" fill="var(--sel)" />
    </svg>
  );
}
