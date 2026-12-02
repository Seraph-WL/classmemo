/** Run from the repository root with npx vitest run --config apps/mobile/tests/interaction-audit.config.mjs */
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import ts from "typescript";
import base from "./vitest.config.mjs";

const output = mkdtempSync(join(tmpdir(), "classmemo-mobile-actions-"));
const hitsFile = join(output, "events.txt");
const bindings = new Set([
  "onPress",
  "onChange",
  "onChangeText",
  "onSelect",
  "onClose",
  "onRefresh",
  "onRemove",
  "onRecordAudio",
]);
const sourceFiles = [
  "apps/mobile/App.tsx",
  ...["components", "screens", "ui"].flatMap((dir) => {
    const path = "apps/mobile/src/" + dir;
    return readdirSync(path)
      .filter((file) => file.endsWith(".tsx"))
      .map((file) => path + "/" + file);
  }),
];

function inventory(file, source) {
  const tree = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const entries = [];
  function visit(node) {
    if (
      ts.isJsxAttribute(node) &&
      bindings.has(node.name.getText(tree)) &&
      node.initializer?.expression
    ) {
      let owner = node;
      while (owner && !ts.isFunctionDeclaration(owner)) owner = owner.parent;
      const position = tree.getLineAndCharacterOfPosition(node.getStart(tree));
      const expression = node.initializer.expression;
      entries.push({
        id: file + ":" + (position.line + 1) + ":" + (position.character + 1),
        component: owner?.name?.text || "",
        element: node.parent.parent.tagName.getText(tree),
        event: node.name.getText(tree),
        begin: expression.getStart(tree),
        end: expression.end,
      });
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return entries;
}

const keys = new Map(
  sourceFiles.map((file) => [
    file,
    inventory(file, readFileSync(file, "utf8")),
  ]),
);
export default {
  ...base,
  plugins: [
    {
      name: "trace-react-native-interactions",
      enforce: "pre",
      transform(source, id) {
        const entries = keys.get(relative(process.cwd(), id));
        if (!entries?.length) return null;
        // Insert at the two boundaries so nested controls keep their own trace.
        const insertions = entries
          .flatMap((entry) => [
            [
              entry.begin,
              `(...args) => { __logAction(${JSON.stringify(entry.id)}); return (`,
            ],
            [entry.end, ")(...args); }"],
          ])
          .sort(([a], [b]) => b - a);
        for (const [position, text] of insertions)
          source = source.slice(0, position) + text + source.slice(position);
        const prelude = `import { appendFileSync as __append } from "node:fs";
        const __logAction = key => __append(${JSON.stringify(hitsFile)},key+"\\n");\n`;
        return { code: prelude + source, map: null };
      },
    },
  ],
  test: {
    ...base.test,
    reporters: [
      "default",
      {
        onTestRunEnd() {
          const hits = new Set(
            existsSync(hitsFile)
              ? readFileSync(hitsFile, "utf8").split("\n")
              : [],
          );
          const entries = [...keys.values()].flat();
          const report = join(output, "interactions.tsv");
          writeFileSync(
            report,
            "source\tcomponent\telement\tevent\ttriggered\n",
          );
          for (const e of entries)
            appendFileSync(
              report,
              [
                e.id,
                e.component,
                e.element,
                e.event,
                hits.has(e.id) ? "yes" : "no",
              ].join("\t") + "\n",
            );
          console.log(
            `Mobile event handlers exercised: ${entries.filter((e) => hits.has(e.id)).length}/${entries.length}. ${report}`,
          );
        },
      },
    ],
  },
};
