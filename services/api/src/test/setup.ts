import { afterAll } from 'vitest';
import { closeTestStores } from './helpers';

// Close the shared PostgreSQL pool and Redis connection when a test file finishes, so the worker can exit.
afterAll(closeTestStores);
