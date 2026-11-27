import { bootstrap } from './bootstrap';

const container = document.getElementById('app');
if (!container) throw new Error('#app container missing');
void bootstrap(container);
