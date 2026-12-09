export const toolCatalog = [
  {
    name: 'search_doctors',
    description: 'Search fictional doctor records by specialty, city, and maximum consultation fee.',
    parameters: {
      type: 'object',
      properties: {
        specialty: { type: 'string', description: 'Medical specialty.' },
        city: { type: 'string', description: 'City to search.' },
        maxFee: { type: 'number', minimum: 0, description: 'Maximum consultation fee in INR.' },
      },
      required: ['specialty', 'city', 'maxFee'],
      additionalProperties: false,
    },
  },
  {
    name: 'check_availability',
    description: 'Look up fictional appointment slots for a doctor on a given date.',
    parameters: {
      type: 'object',
      properties: {
        doctorId: { type: 'string', description: 'Identifier of the fictional doctor.' },
        date: { type: 'string', format: 'date', description: 'Appointment date in YYYY-MM-DD format.' },
      },
      required: ['doctorId', 'date'],
      additionalProperties: false,
    },
  },
];

export const toolNames = toolCatalog.map(({ name }) => name);
