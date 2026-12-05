/**
 * MTR open data: the heavy-rail station list and the Light Rail route list.
 *
 * Both CSVs give topology only — line, direction, order, names — and no
 * coordinates; positions come from OSM (`osm.ts`). The heavy-rail file starts
 * with a byte-order mark and ends in three rows of bare commas, which are not
 * stations.
 */

import { cell, headerBody, parseCsv, requireColumns } from "../../csv";

export interface MtrStationRow {
  line: string;
  /** `UT`, `DT`, or a branch's `LMC-UT`, `TKS-DT`. */
  direction: string;
  code: string;
  id: number;
  nameEn: string;
  sequence: number;
}

export interface LrStopRow {
  route: string;
  /** `1` or `2`. */
  direction: string;
  code: string;
  id: number;
  nameEn: string;
  sequence: number;
}

/** One ordered run of stations: a heavy-rail direction variant or an LR route direction. */
export interface Variant {
  route: string;
  variant: string;
  direction: number;
  stations: { code: string; id: number; name: string }[];
}

function rowsOf(text: string, columns: string[]): { row: string[]; at: Map<string, number> }[] {
  const { header, body } = headerBody(parseCsv(text.replace(/^﻿/, "")));
  const at = requireColumns(
    header.map((name) => name.trim()),
    columns,
  );
  return body.filter((row) => row.some((value) => value.trim() !== "")).map((row) => ({ row, at }));
}

function integer(value: string, what: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) throw new Error(`${what} is not an integer: ${value}`);
  return parsed;
}

export function parseMtrLines(text: string): MtrStationRow[] {
  return rowsOf(text, ["Line Code", "Direction", "Station Code", "Station ID", "English Name", "Sequence"]).map(
    ({ row, at }) => ({
      line: cell(row, at, "Line Code"),
      direction: cell(row, at, "Direction"),
      code: cell(row, at, "Station Code"),
      id: integer(cell(row, at, "Station ID"), "Station ID"),
      nameEn: cell(row, at, "English Name"),
      // "1.00": a float string, but always a whole number.
      sequence: integer(String(Number(cell(row, at, "Sequence"))), "Sequence"),
    }),
  );
}

export function parseLrRoutes(text: string): LrStopRow[] {
  return rowsOf(text, ["Line Code", "Direction", "Stop Code", "Stop ID", "English Name", "Sequence"]).map(
    ({ row, at }) => ({
      route: cell(row, at, "Line Code"),
      direction: cell(row, at, "Direction"),
      code: cell(row, at, "Stop Code"),
      id: integer(cell(row, at, "Stop ID"), "Stop ID"),
      nameEn: cell(row, at, "English Name"),
      sequence: integer(String(Number(cell(row, at, "Sequence"))), "Sequence"),
    }),
  );
}

function group<T extends { sequence: number }>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const list = groups.get(key(row)) ?? [];
    list.push(row);
    groups.set(key(row), list);
  }
  for (const list of groups.values()) list.sort((a, b) => a.sequence - b.sequence);
  return groups;
}

/**
 * Heavy-rail variants. UT is the Next Train API's `UP` and becomes direction 0;
 * DT is `DOWN`, direction 1. A branch (`LMC-UT`) keeps its line's route id and
 * takes the direction of its suffix.
 */
export function mtrVariants(rows: MtrStationRow[]): Variant[] {
  const variants: Variant[] = [];
  for (const list of group(rows, (row) => `${row.line}\t${row.direction}`).values()) {
    const first = list[0] as MtrStationRow;
    const suffix = first.direction.slice(first.direction.lastIndexOf("-") + 1);
    if (suffix !== "UT" && suffix !== "DT") throw new Error(`unknown MTR direction ${first.direction}`);
    variants.push({
      route: first.line,
      variant: first.direction,
      direction: suffix === "UT" ? 0 : 1,
      stations: list.map((row) => ({ code: row.code, id: row.id, name: row.nameEn })),
    });
  }
  return variants.sort((a, b) => (`${a.route}\t${a.variant}` < `${b.route}\t${b.variant}` ? -1 : 1));
}

/** Light Rail route directions: CSV direction 1 is direction 0, 2 is 1. */
export function lrVariants(rows: LrStopRow[]): Variant[] {
  const variants: Variant[] = [];
  for (const list of group(rows, (row) => `${row.route}\t${row.direction}`).values()) {
    const first = list[0] as LrStopRow;
    if (first.direction !== "1" && first.direction !== "2") throw new Error(`unknown LR direction ${first.direction}`);
    variants.push({
      route: first.route,
      variant: first.direction,
      direction: Number(first.direction) - 1,
      stations: list.map((row) => ({ code: row.code, id: row.id, name: row.nameEn })),
    });
  }
  return variants.sort((a, b) => (`${a.route}\t${a.variant}` < `${b.route}\t${b.variant}` ? -1 : 1));
}
