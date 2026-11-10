import i18n from "@/i18n";
import { fromJSON, detectFormat } from "./formats";
import type { ConnectionExport, ExportBundle } from "./formats";
import { connectionsFromCSV } from "./parsers/csv";
import { connectionsFromMobaXterm, extractMobaXtermBundle } from "./parsers/mobaxterm";
import { bundleFromTermius, extractTermiusBundle } from "./parsers/termius";
import { bundleFromZoc } from "./parsers/zoc";
import { bundleFromPutty, extractPuttyBundle } from "./parsers/putty";

export interface Importer {
  key: string;
  label: string;
  icon: string;
  sub: string;
  fileAccept: string;
  hint?: string;
  placeholder: string;
  parse(text: string): ExportBundle;
  /** Optional: one-step extraction from a locally-installed source app. */
  autoExtract?(): Promise<ExportBundle>;
}


function connectionsOnlyBundle(connections: ConnectionExport[]): ExportBundle {
  return { version: 1, exported_at: "", folders: [], connections, identities: [], keys: [], snippets: [], portForwardingRules: [] };
}

export const IMPORTERS: Importer[] = [
  {
    key: "romix",
    label: "RoMix JSON",
    icon: "lucide:braces",
    sub: "JSON",
    fileAccept: ".json",
    placeholder: 'Paste RoMix JSON here, or drop a .json file…\n\n{ "version": 1, "connections": [...] }',
    parse: fromJSON,
  },
  {
    key: "csv",
    label: "CSV",
    icon: "lucide:table-2",
    sub: "Spreadsheet",
    fileAccept: ".csv,.txt",
    placeholder: "Paste CSV here, or drop a file…\n\nname,host,port,username,auth_type,tags",
    parse: (text) => connectionsOnlyBundle(connectionsFromCSV(text)),
  },
  {
    key: "mobaxterm",
    label: "MobaXterm",
    icon: "custom:mobaxterm",
    sub: "Local install · auto-decrypt",
    fileAccept: ".ini,.mxtsessions,.mobaconf,.txt",
    hint: "Requires MobaXterm to be installed (Windows only).",
    placeholder: "Drop MobaXterm.ini here, or paste its contents…",
    parse: (text) => connectionsOnlyBundle(connectionsFromMobaXterm(text)),
    autoExtract: extractMobaXtermBundle,
  },
  {
    key: "termius",
    label: "Termius",
    icon: "simple-icons:termius",
    sub: "Local install · auto-extract",
    fileAccept: ".json",
    hint: "Requires Termius to be installed and logged in.",
    placeholder: "Use Auto Extract for Termius. Pasted legacy Termius dumps are not supported for faithful import.",
    parse: bundleFromTermius,
    autoExtract: extractTermiusBundle,
  },
  {
    key: "zoc",
    label: "ZOC Terminal",
    icon: "custom:zoc",
    sub: "Host Directory · .zhd",
    fileAccept: ".zhd,.txt",
    hint: "Find it in Documents\ZOC9 Files\Options (Windows) or ~/Library/Application Support/ZOC9 Files/Options (macOS). SSH and serial entries are imported; saved passwords are not.",
    placeholder: "Drop HostDirectory.zhd here, or paste its contents…",
    parse: bundleFromZoc,
  },
  {
    key: "putty",
    label: "PuTTY",
    icon: "custom:putty",
    sub: ".reg or session",
    fileAccept: ".reg,.txt",
    hint: "Reads saved sessions from the registry on Windows, or from ~/.putty/sessions on Linux and macOS. You can also drop a .reg export or paste session files. SSH and serial sessions, proxies and tunnels are imported; key files are not.",
    placeholder: "Drop a PuTTY .reg export here, or paste session files…",
    parse: bundleFromPutty,
    autoExtract: extractPuttyBundle,
  },
];

export function parseImport(text: string): ExportBundle | "encrypted" {
  const detected = detectFormat(text.trim());
  if (detected === "romix-encrypted") return "encrypted";
  const importer = detected && IMPORTERS.find((i) => i.key === (detected === "json" ? "romix" : detected));
  if (!importer) throw new Error(i18n.t("common.error.couldNotDetectFormat"));
  return importer.parse(text);
}
