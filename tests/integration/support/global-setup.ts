import type { TestProject } from 'vitest/node';
import { startMockServer } from './mock-server';
import { startStack, type Running, type StackInfo } from './stack';

declare module 'vitest' {
  export interface ProvidedContext { stack: StackInfo }
}

let stack: Running | undefined;
let mock: Awaited<ReturnType<typeof startMockServer>> | undefined;

export default async function setup(project: TestProject) {
  mock = await startMockServer();
  stack = await startStack(mock.origin);
  project.provide('stack', stack.info);
  return async () => {
    await stack?.stop();
    await mock?.close();
  };
}
