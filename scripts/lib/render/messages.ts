// The messages between the diagram page and the GUI that embeds it (window.postMessage): the only definition, used by both sides. Types only, and
// nothing imported: the code of the GUI that runs in the browser reads this file too.

/** What the page tells the GUI. On the wire each one also has `source: 'archlens'`. */
export type DiagramEvent =
  | { type: 'ready' }
  | { type: 'select'; id: string | null }
  | { type: 'context'; id: string; x: number; y: number }
  | { type: 'expand'; id: string }
  | { type: 'theme'; theme: 'light' | 'dark' }
  /** A shortcut of the GUI (Ctrl/Meta+B, Ctrl/Meta+K), Escape or, with something chosen, F2, Delete and C, typed with the focus inside the diagram. */
  | { type: 'key'; key: string; code: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }
  | { type: 'state'; flowing: boolean; labels: boolean; legend: boolean; matrix: boolean }
  /** While the GUI asks for the other end of a relationship: this one. */
  | { type: 'picked'; id: string }
  /** Who is at the point asked for (`over` of the host, the same `n`), if it can be the other end. */
  | { type: 'over'; n: number; id: string | null }
  /** A line was clicked, there; `id` null: something else was, and what was opened for the line closes. */
  | { type: 'line'; id: string | null; x: number; y: number }
  /** Where the chosen node or frame is (or the `at` of `pick`), in px of the page. `visible`: enough of it is on the screen, and it is not being dragged. */
  | { type: 'box'; id: string | null; x: number; y: number; w: number; h: number; visible: boolean };

/** The actions the GUI may ask for. */
export type HostAct = 'play' | 'flow' | 'labels' | 'legend' | 'matrix' | 'fit' | 'svg' | 'png' | 'present' | 'glossary';

/** What the GUI tells the page. On the wire each one also has `source: 'archlens-host'`. */
export type HostMessage =
  /** `kind`: the type of relationship the glossary opens at. */
  | { type: 'act'; act: HostAct; kind?: string }
  | { type: 'theme'; theme: 'light' | 'dark' }
  /** `focus`: besides highlighting it, centers the node (chosen in the search or in the card). */
  | { type: 'select'; id: string | null; focus?: boolean }
  /** Paints these elements, and the lines that reach them, as on their way out; none: takes the paint away. */
  | { type: 'mark'; ids: string[] }
  /** The other end of a relationship of `from` is asked for: a click tells it (`picked`) and chooses nothing. `not`: who cannot be it. `at`: whose place to tell. `from` null: no more. */
  | { type: 'pick'; from: string | null; not: string[]; at?: string }
  /** While `pick`: a line is being pulled, and is at that point, in px of the page. Who is there lights up, and is told, once per message. */
  | { type: 'over'; n: number; x: number; y: number }
  /** The line is not over the page any more. */
  | { type: 'over'; n: number; x: null; y: null };
