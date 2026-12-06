import { FileMetadata, Service } from "@/api/types";
import { MenuItem } from "@/store/contextMenuStore";
import {
  EditableFileDomain,
  getEditableFileDomains,
  isInFileDomain,
} from "@/utils/fileDomains";

export type FileLocationAction = { fileIds: number[] } & (
  | { kind: "add"; destination: EditableFileDomain }
  | { kind: "delete"; source: EditableFileDomain }
  | {
      kind: "move";
      source: EditableFileDomain;
      destination: EditableFileDomain;
      strict: boolean;
    }
);

// Tooltips copied from the Hydrus client's file menus.
const ADD_DESCRIPTION = "Duplicate the files to this local file domain.";
const DELETE_DESCRIPTION = "Delete this file.";
const MOVE_DESCRIPTION =
  "Add the files to the destination and delete from the source.";
const MERGE_MOVE_DESCRIPTION = `${MOVE_DESCRIPTION} Works when files are already in the destination.`;
const STRICT_MOVE_DESCRIPTION = `${MOVE_DESCRIPTION} Only works on files not already in the destination.`;

function group(id: string, label: string, items: MenuItem[]): MenuItem[] {
  const [first] = items;
  if (!first) return [];
  if (items.length === 1) {
    return [{ ...first, label: `${label} ${first.label}` }];
  }
  return [{ id, label, items }];
}

export function fileLocationMenu(
  files: FileMetadata[],
  services: Record<string, Service>,
  onAction: (action: FileLocationAction) => void,
): MenuItem[] {
  const domains = getEditableFileDomains(services);
  const memberships = new Map(
    domains.map((domain) => [
      domain.serviceKey,
      new Set(
        files
          .filter((file) => isInFileDomain(file, services, domain.serviceKey))
          .map((file) => file.file_id),
      ),
    ]),
  );
  const localIds = new Set(
    [...memberships.values()].flatMap((ids) => [...ids]),
  );
  const current: MenuItem[] = [];
  const adds: MenuItem[] = [];
  const deletes: MenuItem[] = [];
  const moves: MenuItem[] = [];
  const strictMoves: MenuItem[] = [];
  let hasOverlap = false;
  const countLabel = (label: string, count: number) =>
    files.length === 1 ? label : `${label} (${count})`;
  const item = (
    id: string,
    label: string,
    description: string,
    action: FileLocationAction,
  ): MenuItem => ({
    id,
    label: countLabel(label, action.fileIds.length),
    description,
    onClick: () => onAction(action),
  });

  for (const domain of domains) {
    const key = domain.serviceKey;
    const memberIds = [...memberships.get(key)!];
    if (memberIds.length > 0) {
      current.push({
        id: `in-${key}`,
        label: countLabel(domain.name, memberIds.length),
        disabled: true,
      });
      deletes.push(
        item(`delete-from-${key}`, domain.name, DELETE_DESCRIPTION, {
          kind: "delete",
          source: domain,
          fileIds: memberIds,
        }),
      );
    }
    const missingIds = [...localIds].filter(
      (id) => !memberships.get(key)!.has(id),
    );
    if (missingIds.length > 0) {
      adds.push(
        item(`add-to-${key}`, domain.name, ADD_DESCRIPTION, {
          kind: "add",
          destination: domain,
          fileIds: missingIds,
        }),
      );
    }
    if (memberIds.length === 0) continue;

    for (const destination of domains) {
      if (destination === domain) continue;
      const destinationIds = memberships.get(destination.serviceKey)!;
      const missingIds = memberIds.filter((id) => !destinationIds.has(id));
      const id = `move-${key}-to-${destination.serviceKey}`;
      const label = `from ${domain.name} to ${destination.name}`;
      const action = {
        kind: "move" as const,
        source: domain,
        destination,
        strict: false,
        fileIds: memberIds,
      };
      moves.push(item(id, label, MERGE_MOVE_DESCRIPTION, action));
      if (missingIds.length < memberIds.length) {
        hasOverlap = true;
        if (missingIds.length > 0) {
          strictMoves.push(
            item(`${id}-strict`, label, STRICT_MOVE_DESCRIPTION, {
              ...action,
              strict: true,
              fileIds: missingIds,
            }),
          );
        }
      }
    }
  }

  if (current.length === 0) return [];
  // With no files already in a destination, merge and strict moves are the
  // same action, so only one plain "Move" menu is shown.
  if (!hasOverlap) {
    for (const move of moves) move.description = MOVE_DESCRIPTION;
  }
  return [
    ...group("delete-from", "Delete from", deletes),
    {
      id: "file-locations",
      label: "Locations",
      items: [
        ...group("currently-in", "Currently in", current),
        ...group("add-to", "Add to", adds),
        ...group("move", hasOverlap ? "Move (merge)" : "Move", moves),
        ...group("move-strict", "Move (strict)", strictMoves),
      ],
    },
  ];
}
