// Lets the island registry (plain TypeScript) import .astro components; `astro check` is not part of the build.
declare module '*.astro' {
  const component: any;
  export default component;
}
