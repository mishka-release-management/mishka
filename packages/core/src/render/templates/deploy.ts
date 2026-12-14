/** The Deploy sub-issue: one section per environment. */
export const deploy = {
  frame: `## Deploy

Deploy to each environment in step order. Repositories in a parallel step can deploy together.
`,
  // The blank lines around a step's label keep it out of the previous step's list.
  environment: `### {{name}}
{{#locked}}

_Unlocks when the {{previous}} gates pass._
{{/locked}}
{{^locked}}
{{#steps}}

**Step {{number}}{{#parallel}} (parallel){{/parallel}}**

{{#repos}}
{{#skipped}}
- {{name}}: No changes, skipped{{#warning}} — **Warning:** {{.}}{{/warning}}
{{/skipped}}
{{^skipped}}
- [{{#ticked}}x{{/ticked}}{{^ticked}} {{/ticked}}] <!-- mishka:item {{{id}}} {{fingerprint}} --> {{#workflowUrl}}[{{name}}]({{.}}){{/workflowUrl}}{{#workflow}}: run {{.}}{{#inputs}}{{lead}} {{input}}{{/inputs}}{{/workflow}}{{^workflowUrl}}{{name}}: no deploy workflow configured{{/workflowUrl}}{{#warning}} — **Warning:** {{.}}{{/warning}}
{{/skipped}}
{{/repos}}
{{/steps}}
{{/locked}}
`,
};
