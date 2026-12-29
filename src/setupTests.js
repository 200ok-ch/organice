/* global globalThis */
// Jest setup file for @testing-library/jest-dom
import '@testing-library/jest-dom';
import { TextDecoder, TextEncoder } from 'util';

// jsdom lacks the encoding API that browsers provide.
globalThis.TextEncoder = TextEncoder;
globalThis.TextDecoder = TextDecoder;
