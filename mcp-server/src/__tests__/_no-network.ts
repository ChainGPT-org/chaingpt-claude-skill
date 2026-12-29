/**
 * Loaded before every test file (vitest.config.mjs). Tests only talk to this computer: any other connection is refused
 * and fails the test that opened it, also when the code under test swallows the error. Give the test a made-up answer instead.
 * Processes a test starts itself aren't covered. A connection opened after its test has ended fails the test running then,
 * and one opened after the last test of a file isn't reported.
 */
import { Socket } from 'node:net';
import { afterAll, afterEach } from 'vitest';

export const refused: string[] = [];
const connect = Socket.prototype.connect;

Socket.prototype.connect = function (this: Socket, ...args: any[]) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]; // net.connect passes its arguments on as one list
  const options = typeof first === 'object' ? first : { port: first, host: typeof args[1] === 'string' ? args[1] : undefined };
  const host = String(options.host ?? 'localhost');
  // With a lookup of the caller's own, localhost can be any address.
  if (options.path || /^(127\.\d+\.\d+\.\d+|::1|\[::1\])$/.test(host) || (host === 'localhost' && !options.lookup)) {
    return (connect as any).apply(this, args);
  }
  const refuse = () => {
    refused.push(`${host}:${options.port}`);
    return new Error(`Tests must not reach ${host}: give this test a made-up answer.`);
  };
  // Fails like an unknown name. A lookup of the caller's own runs first, because it may refuse the name itself.
  const { lookup } = options;
  const refusing = {
    ...options, // a copy: the caller may use its options again
    host: 'refused.invalid', // an address is never looked up
    lookup: (_name: string, how: unknown, done: (error: Error) => void) =>
      lookup ? lookup(host, how, (error: Error | null) => done(error ?? refuse())) : done(refuse()),
  };
  return (connect as any).call(this, refusing, args.flat().find(a => typeof a === 'function'));
} as typeof connect;

const check = () => {
  const hosts = [...new Set(refused.splice(0))];
  if (hosts.length) throw new Error(`This test tried to reach a real server: ${hosts.join(', ')}. Give it a made-up answer.`);
};
afterEach(check);
afterAll(check);
