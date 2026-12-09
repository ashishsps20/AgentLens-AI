// These versioned definitions are referenced by historical records.
export function protectDefinition(schema, message) {
  function rejectEdit() { throw new Error(message); }

  schema.pre('save', function () {
    if (!this.isNew) rejectEdit();
  });
  schema.pre(['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace',
    'deleteMany', 'findOneAndDelete'], rejectEdit);
  schema.pre('deleteOne', { document: true, query: true }, rejectEdit);
  schema.pre('bulkWrite', function (operations) {
    if (operations.some(operation => !operation.insertOne)) rejectEdit();
  });
}
