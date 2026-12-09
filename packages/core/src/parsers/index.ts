// Side-effect imports register each code parser with the singleton registry.
import "./apex/index.js";
import "./lwc/index.js";
import "./aura/index.js";
import "./flow/index.js";
import "./object/index.js";
import "./security/index.js";
import "./integration/index.js";
import "./vlocity/index.js";
import "./omnistudio/index.js";
import "./vf/index.js";
import "./presentation/index.js";
import "./reporting/index.js";
import "./genai/index.js";
import "./experience/index.js";
import "./sf-misc/index.js";
import "./generic/index.js";

export * from "./contract.js";
export { parserRegistry, resetRegistryForTests } from "./registry.js";
export { resolveCrossFlavor, normalizeKey } from "./cross-flavor-resolver.js";
export {
  resolveApexMethodArity,
  type ArityResolveOpts,
  type ArityResolveResult,
} from "./apex/arity-resolver.js";
export {
  resolveApexDispatch,
  APEX_DISPATCH_RESOLVER,
  type ApexDispatchResult,
} from "./apex/dispatch-resolver.js";
export {
  resolveFlowApexMethods,
  type FlowInvocableResolveResult,
} from "./flow/invocable-resolver.js";
export {
  resolveFlowRelationshipPaths,
  type FlowRelationshipResolveResult,
} from "./flow/relationship-resolver.js";
export { ParserWorkerPool } from "./worker-pool.js";
export { loadAllRules } from "./rules/_loader.js";
export { RuleBasedParser } from "./rules/_engine.js";
