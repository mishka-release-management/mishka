/** The Prechecks sub-issue: one section per repo. */
export const prechecks = {
  frame: `## Prechecks

The checks for each repository. Tick a manual item once you have verified it.
`,
  repo: `### {{name}}

{{#items}}
{{#manual}}- [ ] <!-- mishka:item {{id}} {{fingerprint}} --> {{/manual}}{{^manual}}- **{{result}}:** {{/manual}}{{label}}{{#summary}}: {{.}}{{/summary}}
{{/items}}
{{^items}}
No prechecks ran.
{{/items}}
`,
};
