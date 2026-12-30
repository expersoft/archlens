// The script of the diagram page. It is the only module that runs when loaded: npm run client joins all of them into ../client.gen.ts.
// The order is the one the listeners are called in.
import { initFrames } from './box.ts';
import { initBridge, post } from './bridge.ts';
import { initCard, pinCard, preview } from './card.ts';
import { initDrawer } from './drawer.ts';
import { initKeys, initPresentation, present } from './keys.ts';
import { initMatrix } from './matrix.ts';
import { play, stop } from './play.ts';
import { initRings } from './ring.ts';
import { embedded, initState, state } from './state.ts';
import { initTheme } from './theme.ts';
import { trace } from './trace.ts';
import { followAddress, show } from './views.ts';
import { fit, focusNode, initZoom, watchSize } from './zoom.ts';

initState();
initRings();
initTheme();
initFrames();
initZoom();
initCard();
watchSize();
initDrawer();
initMatrix();
initPresentation();
initKeys();
initBridge();
followAddress();
if (embedded()) post({ type: 'ready' });
// For the visual check (deliver.ts) and the tests.
Object.assign(window, { archlens: { show, fit, focusNode, trace, play, stop, present, preview, pinCard, data: state.data, get current() { return state.current; } } });
