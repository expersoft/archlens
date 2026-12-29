// Gerado por `npm run schemas` a partir dos JSON Schemas (scripts/gen-schemas.mjs). Não edite.
// Os formatos como são gravados; a base lida do disco pode ter campo ausente, nulo ou de outro tipo (unchecked.ts).
export interface RawModel {
  archlens?: string;
  name?: string;
  description?: string;
  meta?: {
    [k: string]: unknown;
  };
  assumptions?: string[];
  /**
   * property catalog (archlens.json)
   */
  properties?: {
    [k: string]: {
      label?: string;
      type?: "string" | "number" | "boolean" | "string[]";
      values?: unknown[];
      appliesTo?: string[];
    };
  };
  model: {
    elements: RawElement[];
    relationships?: RawRelationship[];
    [k: string]: unknown;
  };
  views?: ViewSpec[];
  changelog?: RawChangelogEntry[];
  [k: string]: unknown;
}
export interface RawElement {
  id: string;
  type:
    | "resource"
    | "capability"
    | "value-stream"
    | "course-of-action"
    | "business-actor"
    | "business-role"
    | "business-collaboration"
    | "business-interface"
    | "business-process"
    | "business-function"
    | "business-interaction"
    | "business-event"
    | "business-service"
    | "business-object"
    | "contract"
    | "representation"
    | "product"
    | "application-component"
    | "application-collaboration"
    | "application-interface"
    | "application-function"
    | "application-interaction"
    | "application-process"
    | "application-event"
    | "application-service"
    | "data-object"
    | "node"
    | "device"
    | "system-software"
    | "technology-collaboration"
    | "technology-interface"
    | "path"
    | "communication-network"
    | "technology-function"
    | "technology-process"
    | "technology-interaction"
    | "technology-event"
    | "technology-service"
    | "artifact"
    | "equipment"
    | "facility"
    | "distribution-network"
    | "material"
    | "stakeholder"
    | "driver"
    | "assessment"
    | "goal"
    | "outcome"
    | "principle"
    | "requirement"
    | "constraint"
    | "meaning"
    | "value"
    | "work-package"
    | "deliverable"
    | "implementation-event"
    | "plateau"
    | "gap"
    | "grouping"
    | "location";
  name?: string;
  description?: string;
  technology?: string;
  tags?: string[];
  external?: boolean;
  c4?: {
    kind: "person" | "softwareSystem" | "container" | "component" | "deploymentNode" | "infrastructureNode";
  };
  parent?: string;
  group?: string | null;
  properties?: {
    [k: string]: string | number | boolean | string[];
  };
  owner?: string;
  url?: string;
  inferred?: boolean;
  confidence?: "alta" | "média" | "baixa" | "high" | "medium" | "low";
  source?: string;
  aliases?: string[];
  status?: "draft" | "planned" | "active" | "deprecated" | "retired";
  statusReason?: string;
  sources?: RawSource[];
}
export interface RawSource {
  kind: "prompt" | "repo" | "doc" | "manual";
  ref?: string;
  path?: string;
  line?: number;
  excerpt?: string;
  date?: string;
}
export interface RawRelationship {
  id?: string;
  from: string;
  to: string;
  type?:
    | "composition"
    | "aggregation"
    | "assignment"
    | "realization"
    | "serving"
    | "access"
    | "influence"
    | "triggering"
    | "flow"
    | "specialization"
    | "association";
  description?: string;
  technology?: string;
  accessType?: "read" | "write" | "readwrite" | "access";
  tags?: string[];
  properties?: {
    [k: string]: string | number | boolean | string[];
  };
  inferred?: boolean;
  status?: "draft" | "planned" | "active" | "deprecated" | "retired";
  statusReason?: string;
  sources?: RawSource[];
}
export interface ViewSpec {
  key: string;
  notation: "c4" | "archimate";
  title?: string;
  description?: string;
  include?: string[];
  exclude?: string[];
  layout?: {
    direction?: "RIGHT" | "DOWN" | "LEFT" | "UP" | "auto";
    aspectRatio?: number;
    style?: "auto" | "flow" | "bands" | "bands-flow";
  };
  animation?: "trace" | "story" | "impact" | "layers";
  edgeLabels?: boolean;
  level?: "landscape" | "context" | "container" | "component" | "dynamic";
  scope?: string;
  /**
   * groupings: cut the view to their members (only, crossOnly) and draw frames
   */
  groups?: {
    /**
     * @minItems 1
     */
    only?: [string, ...string[]];
    crossOnly?: boolean;
    frames?: boolean;
  };
  /**
   * keep only the nodes with these property values: every key must match, any value of a key; ancestors stay as frames; dynamic views ignore it
   */
  where?: {
    [k: string]: string | number | boolean | [string | number | boolean, ...(string | number | boolean)[]];
  };
  /**
   * C4 container/dynamic: other software systems whose containers are also shown, each inside its own boundary
   */
  expand?: string[];
  focus?: string[];
  depth?: number;
  steps?: {
    from?: string;
    to?: string;
    rel?: string;
    description?: string;
    technology?: string;
    [k: string]: unknown;
  }[];
  viewpoint?:
    | "business"
    | "application"
    | "technology"
    | "strategy"
    | "motivation"
    | "implementation-migration"
    | "application-cooperation"
    | "implementation-deployment"
    | "layered"
    | "impact"
    | "product-support"
    | "custom";
  layers?: (
    "motivation" | "strategy" | "business" | "application" | "technology" | "physical" | "implementation" | "other"
  )[];
  types?: string[];
  anchor?: string;
  traverse?: {
    mode?: "supporters" | "dependents" | "both";
    via?: (
      | "composition"
      | "aggregation"
      | "assignment"
      | "realization"
      | "serving"
      | "access"
      | "influence"
      | "triggering"
      | "flow"
      | "specialization"
      | "association"
    )[];
    maxDepth?: number;
    hierarchy?: boolean;
  };
  granularity?: "component" | "container" | "system";
  collapse?: string[];
  /**
   * lifecycle statuses shown (default: all but retired)
   */
  status?: ("draft" | "planned" | "active" | "deprecated" | "retired")[];
  nesting?:
    | "edges"
    | "nested"
    | {
        mode: "edges" | "nested";
        depth?: number;
        except?: string[];
      };
  derive?: boolean;
  output?: ("diagram" | "matrix")[];
  [k: string]: unknown;
}
export interface RawChangelogEntry {
  id: string;
  date: string;
  source?: RawSource;
  summary?: string;
  /**
   * who made the change (a name, never an email)
   */
  author?: string;
  added?: string[];
  changed?: string[];
  status?: {
    [k: string]: "draft" | "planned" | "active" | "deprecated" | "retired";
  };
  removed?: string[];
  decisions?: string[];
  /**
   * nodes whose documentation this round changed (never the text)
   */
  docs?: string[];
  [k: string]: unknown;
}
export interface Delta {
  "archlens-delta": "1.0";
  source?: RawSource;
  summary?: string;
  name?: string;
  description?: string;
  assumptions?: string[];
  model?: {
    elements?: DeltaElement[];
    relationships?: DeltaRelationship[];
    [k: string]: unknown;
  };
  views?: ViewSpec[];
  ops?: (
    | {
        op: "rename";
        id: string;
        name: string;
      }
    | {
        op: "alias";
        id: string;
        add: string[];
      }
    | {
        op: "status";
        id: string;
        status: "draft" | "planned" | "active" | "deprecated" | "retired";
        reason?: string;
      }
    | {
        op: "remove";
        id: string;
      }
  )[];
  /**
   * documentation of nodes: the text replaces the whole of it, "" clears it
   */
  docs?: {
    id: string;
    text: string;
  }[];
  [k: string]: unknown;
}
export interface DeltaElement {
  id: string;
  type?:
    | "c4:person"
    | "c4:softwareSystem"
    | "c4:container"
    | "c4:component"
    | "c4:deploymentNode"
    | "c4:infrastructureNode"
    | "archimate:resource"
    | "resource"
    | "archimate:capability"
    | "capability"
    | "archimate:value-stream"
    | "value-stream"
    | "archimate:course-of-action"
    | "course-of-action"
    | "archimate:business-actor"
    | "business-actor"
    | "archimate:business-role"
    | "business-role"
    | "archimate:business-collaboration"
    | "business-collaboration"
    | "archimate:business-interface"
    | "business-interface"
    | "archimate:business-process"
    | "business-process"
    | "archimate:business-function"
    | "business-function"
    | "archimate:business-interaction"
    | "business-interaction"
    | "archimate:business-event"
    | "business-event"
    | "archimate:business-service"
    | "business-service"
    | "archimate:business-object"
    | "business-object"
    | "archimate:contract"
    | "contract"
    | "archimate:representation"
    | "representation"
    | "archimate:product"
    | "product"
    | "archimate:application-component"
    | "application-component"
    | "archimate:application-collaboration"
    | "application-collaboration"
    | "archimate:application-interface"
    | "application-interface"
    | "archimate:application-function"
    | "application-function"
    | "archimate:application-interaction"
    | "application-interaction"
    | "archimate:application-process"
    | "application-process"
    | "archimate:application-event"
    | "application-event"
    | "archimate:application-service"
    | "application-service"
    | "archimate:data-object"
    | "data-object"
    | "archimate:node"
    | "node"
    | "archimate:device"
    | "device"
    | "archimate:system-software"
    | "system-software"
    | "archimate:technology-collaboration"
    | "technology-collaboration"
    | "archimate:technology-interface"
    | "technology-interface"
    | "archimate:path"
    | "path"
    | "archimate:communication-network"
    | "communication-network"
    | "archimate:technology-function"
    | "technology-function"
    | "archimate:technology-process"
    | "technology-process"
    | "archimate:technology-interaction"
    | "technology-interaction"
    | "archimate:technology-event"
    | "technology-event"
    | "archimate:technology-service"
    | "technology-service"
    | "archimate:artifact"
    | "artifact"
    | "archimate:equipment"
    | "equipment"
    | "archimate:facility"
    | "facility"
    | "archimate:distribution-network"
    | "distribution-network"
    | "archimate:material"
    | "material"
    | "archimate:stakeholder"
    | "stakeholder"
    | "archimate:driver"
    | "driver"
    | "archimate:assessment"
    | "assessment"
    | "archimate:goal"
    | "goal"
    | "archimate:outcome"
    | "outcome"
    | "archimate:principle"
    | "principle"
    | "archimate:requirement"
    | "requirement"
    | "archimate:constraint"
    | "constraint"
    | "archimate:meaning"
    | "meaning"
    | "archimate:value"
    | "value"
    | "archimate:work-package"
    | "work-package"
    | "archimate:deliverable"
    | "deliverable"
    | "archimate:implementation-event"
    | "implementation-event"
    | "archimate:plateau"
    | "plateau"
    | "archimate:gap"
    | "gap"
    | "archimate:grouping"
    | "grouping"
    | "archimate:location"
    | "location";
  name?: string;
  description?: string;
  technology?: string;
  tags?: string[];
  external?: boolean;
  c4?: {
    kind: "person" | "softwareSystem" | "container" | "component" | "deploymentNode" | "infrastructureNode";
  };
  parent?: string;
  group?: string | null;
  properties?: {
    [k: string]: string | number | boolean | string[] | null;
  };
  owner?: string;
  url?: string;
  inferred?: boolean;
  confidence?: "alta" | "média" | "baixa" | "high" | "medium" | "low";
  source?: string;
  aliases?: string[];
  status?: "draft" | "planned" | "active" | "deprecated" | "retired";
  statusReason?: string;
  sources?: RawSource[];
  archimate?:
    | "resource"
    | "archimate:resource"
    | "capability"
    | "archimate:capability"
    | "value-stream"
    | "archimate:value-stream"
    | "course-of-action"
    | "archimate:course-of-action"
    | "business-actor"
    | "archimate:business-actor"
    | "business-role"
    | "archimate:business-role"
    | "business-collaboration"
    | "archimate:business-collaboration"
    | "business-interface"
    | "archimate:business-interface"
    | "business-process"
    | "archimate:business-process"
    | "business-function"
    | "archimate:business-function"
    | "business-interaction"
    | "archimate:business-interaction"
    | "business-event"
    | "archimate:business-event"
    | "business-service"
    | "archimate:business-service"
    | "business-object"
    | "archimate:business-object"
    | "contract"
    | "archimate:contract"
    | "representation"
    | "archimate:representation"
    | "product"
    | "archimate:product"
    | "application-component"
    | "archimate:application-component"
    | "application-collaboration"
    | "archimate:application-collaboration"
    | "application-interface"
    | "archimate:application-interface"
    | "application-function"
    | "archimate:application-function"
    | "application-interaction"
    | "archimate:application-interaction"
    | "application-process"
    | "archimate:application-process"
    | "application-event"
    | "archimate:application-event"
    | "application-service"
    | "archimate:application-service"
    | "data-object"
    | "archimate:data-object"
    | "node"
    | "archimate:node"
    | "device"
    | "archimate:device"
    | "system-software"
    | "archimate:system-software"
    | "technology-collaboration"
    | "archimate:technology-collaboration"
    | "technology-interface"
    | "archimate:technology-interface"
    | "path"
    | "archimate:path"
    | "communication-network"
    | "archimate:communication-network"
    | "technology-function"
    | "archimate:technology-function"
    | "technology-process"
    | "archimate:technology-process"
    | "technology-interaction"
    | "archimate:technology-interaction"
    | "technology-event"
    | "archimate:technology-event"
    | "technology-service"
    | "archimate:technology-service"
    | "artifact"
    | "archimate:artifact"
    | "equipment"
    | "archimate:equipment"
    | "facility"
    | "archimate:facility"
    | "distribution-network"
    | "archimate:distribution-network"
    | "material"
    | "archimate:material"
    | "stakeholder"
    | "archimate:stakeholder"
    | "driver"
    | "archimate:driver"
    | "assessment"
    | "archimate:assessment"
    | "goal"
    | "archimate:goal"
    | "outcome"
    | "archimate:outcome"
    | "principle"
    | "archimate:principle"
    | "requirement"
    | "archimate:requirement"
    | "constraint"
    | "archimate:constraint"
    | "meaning"
    | "archimate:meaning"
    | "value"
    | "archimate:value"
    | "work-package"
    | "archimate:work-package"
    | "deliverable"
    | "archimate:deliverable"
    | "implementation-event"
    | "archimate:implementation-event"
    | "plateau"
    | "archimate:plateau"
    | "gap"
    | "archimate:gap"
    | "grouping"
    | "archimate:grouping"
    | "location"
    | "archimate:location";
  children?: DeltaElement[];
}
export interface DeltaRelationship {
  id?: string;
  from: string;
  to: string;
  type?:
    | "uses"
    | "c4:uses"
    | "archimate:composition"
    | "composition"
    | "archimate:aggregation"
    | "aggregation"
    | "archimate:assignment"
    | "assignment"
    | "archimate:realization"
    | "realization"
    | "archimate:serving"
    | "serving"
    | "archimate:access"
    | "access"
    | "archimate:influence"
    | "influence"
    | "archimate:triggering"
    | "triggering"
    | "archimate:flow"
    | "flow"
    | "archimate:specialization"
    | "specialization"
    | "archimate:association"
    | "association";
  description?: string;
  technology?: string;
  accessType?: "read" | "write" | "readwrite" | "access";
  tags?: string[];
  properties?: {
    [k: string]: string | number | boolean | string[];
  };
  inferred?: boolean;
  status?: "draft" | "planned" | "active" | "deprecated" | "retired";
  statusReason?: string;
  sources?: RawSource[];
}
export interface MergePlan {
  "archlens-plan": "1.0";
  base?: string;
  baseHash: string;
  storeVersion?: string | null;
  created?: string;
  delta: Delta;
  items: {
    n: number;
    key: string;
    class: "new" | "unchanged" | "enrich" | "conflict" | "possible-duplicate" | "op";
    kind?: "element" | "relationship" | "view" | "assumption" | "doc";
    field?: string;
    when?: string;
    resolution?: string | null;
    [k: string]: unknown;
  }[];
  summary?: {
    [k: string]: number;
  };
  blocked?: boolean;
  errors?: unknown[];
  state?: "open" | "final";
  entry?: {
    [k: string]: unknown;
  } | null;
  ops?: {
    op:
      | "setManifest"
      | "upsertElement"
      | "removeElement"
      | "upsertRelationship"
      | "removeRelationship"
      | "putView"
      | "removeView"
      | "putNote"
      | "putDoc"
      | "appendHistory";
    [k: string]: unknown;
  }[];
  objects?: {
    [k: string]: string | null;
  };
  knownCandidates?: {
    [k: string]: string[];
  };
  [k: string]: unknown;
}
