// The ELK engine and the graph it gives back.
import { createRequire } from 'node:module';
import type { ElkEdgeSection, ElkExtendedEdge, ElkNode } from 'elkjs';

/** What ELK gives back: the same graph, with the position and the size (optional in the types of the library) filled in. */
export interface PlacedNode extends ElkNode { x: number; y: number; width: number; height: number; children?: PlacedNode[]; edges?: PlacedEdge[] }
export interface PlacedLabel { x: number; y: number; width: number; height: number }
interface PlacedEdge extends ElkExtendedEdge { labels?: PlacedLabel[]; sections?: ElkEdgeSection[] }
interface Elk { layout(graph: ElkNode): Promise<PlacedNode> }

const require = createRequire(import.meta.url);
let elk: Elk | undefined; // loaded at the first layout: most of what imports this module never draws
export const elkEngine = (): Elk => (elk ??= new (require('../../vendor/elk.bundled.js'))());
