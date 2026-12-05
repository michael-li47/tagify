// jest-dom adds custom jest matchers for asserting on DOM nodes.
// allows you to do things like:
// expect(element).toHaveTextContent(/react/i)
// learn more: https://github.com/testing-library/jest-dom
import '@testing-library/jest-dom';

// react-router 7 reaches for TextEncoder/TextDecoder at import time, and the
// jsdom bundled with jest 27 (pinned by react-scripts 5.0.1) does not provide
// them as globals. Node has had them since v11; this just exposes them.
//
// Temporary. The Vite/Vitest migration removes the need for it, along with the
// moduleNameMapper entries in package.json — see FE #18.
import { TextEncoder, TextDecoder } from 'util';

if (typeof global.TextEncoder === 'undefined') {
  global.TextEncoder = TextEncoder;
}
if (typeof global.TextDecoder === 'undefined') {
  global.TextDecoder = TextDecoder;
}
