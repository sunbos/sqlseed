import {loadMessages} from '../../i18n.js';

await loadMessages(new URL('./payments.json', import.meta.url));
