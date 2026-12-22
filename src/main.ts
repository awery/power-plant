import './styles.css';
import { PLANTS } from './plants';
import { App } from './ui/App';

const app = new App(document.getElementById('app')!, PLANTS);
// handy in the browser console: window.bench.instance.sim, and so on
(window as unknown as { bench: unknown }).bench = app.bench;
app.start();
