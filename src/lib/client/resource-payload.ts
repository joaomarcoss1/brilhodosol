type ResourceFieldReference = {
  name: string;
};

export function buildResourceSavePayload({
  fields,
  form,
  editingId,
  omitFieldNames = []
}: {
  fields: ResourceFieldReference[];
  form: Record<string, unknown>;
  editingId?: unknown;
  omitFieldNames?: string[];
}) {
  const omittedFields = new Set(omitFieldNames);
  const payload: Record<string, unknown> = {};

  for (const field of fields) {
    if (omittedFields.has(field.name)) continue;
    if (!Object.prototype.hasOwnProperty.call(form, field.name)) continue;
    payload[field.name] = form[field.name];
  }

  if (editingId !== undefined && editingId !== null) {
    payload.id = editingId;
  }

  return payload;
}
