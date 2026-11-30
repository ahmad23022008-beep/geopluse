import serverless from 'serverless-http';
import { createApp, type AppDependencies } from './app.js';

export function createNetlifyHandler(dependencies: AppDependencies) {
  return serverless(createApp(dependencies), {
    basePath: '/.netlify/functions/api',
  });
}
