/** The Prechecks sub-issue: one section per repo. */
export const prechecks = {
  frame: `## Prechecks

The checks for each repository. Tick a manual item once you have verified it.
`,
  repo: `{{#sha}}
<!-- mishka:sha {{.}} -->
{{/sha}}
### {{name}}

{{#items}}
{{#manual}}- [ ] <!-- mishka:item {{{id}}} {{fingerprint}} --> {{/manual}}{{^manual}}- **{{result}}:** {{/manual}}{{#url}}[{{/url}}{{label}}{{#url}}]({{url}}){{/url}}{{#summary}}: {{.}}{{/summary}}
{{/items}}
{{^items}}
No prechecks ran.
{{/items}}
`,
};
