// Async-loaded Framer Motion feature bundle for <LazyMotion>. Keeping this in
// its own module lets it be code-split out of the first-load JS — the ~30KB of
// DOM animation + layout + drag features load after hydration instead of
// blocking initial paint. domMax is the superset needed by the drag/layout
// module selector; every other section only needs a subset of it.
import { domMax } from "motion/react";

export default domMax;
