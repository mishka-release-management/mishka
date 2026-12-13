/** The Deploy sub-issue: one section per environment. */
export const deploy = {
  frame: `## Deploy

Deploy to each environment in step order. Repositories in a parallel step can deploy together.
`,
  // The blank lines around a step's label keep it out of the previous step's list.
  environment: `### {{name}}
{{#steps}}

**{{label}}**

{{#repos}}
{{#skipped}}
- {{name}}: No changes, skipped
{{/skipped}}
{{^skipped}}
- [ ] {{#workflowUrl}}[{{name}}]({{.}}){{/workflowUrl}}{{^workflowUrl}}{{name}}{{/workflowUrl}}
{{/skipped}}
{{/repos}}
{{/steps}}
`,
};
