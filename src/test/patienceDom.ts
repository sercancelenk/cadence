import { configure } from '@testing-library/dom';
import { PATIENCE_MS } from './patience';

/** The same patience for `waitFor` and `findBy…` of Testing Library. */
configure({ asyncUtilTimeout: PATIENCE_MS });
