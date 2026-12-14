/** The Testing sub-issue: one section per repo. */
export const testing = {
  frame: `## Testing

The pull requests to validate in this release. Tick each one once it has been tested.
`,
  repo: `{{#sha}}
<!-- mishka:sha {{.}} -->
{{/sha}}
### {{name}}

{{#note}}
_{{.}}_

{{/note}}
{{#prs}}
- [ ] <!-- mishka:item {{{id}}} {{fingerprint}} --> [#{{number}}]({{url}}) {{title}} (by {{author}}){{#midRelease}} — _added mid-release_{{/midRelease}}
{{/prs}}
{{^prs}}
No pull requests to test.
{{/prs}}
{{#more}}

_{{.}}{{#moreUrl}}: {{.}}{{/moreUrl}}_
{{/more}}
`,
};
