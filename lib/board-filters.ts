export const labelsPerPage = 20;
export const labelQueryLengthLimit = 4_000;
// Each UUID occupies 36 characters, with one comma between selections.
export const labelSelectionLimit = Math.floor((labelQueryLengthLimit + 1) / 37);
