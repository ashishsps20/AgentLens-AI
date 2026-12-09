import { ToolExecutionError } from './execution-error.js';

// Fictional fixtures. The order here is also the search result order.
const doctors = [
  { id: 'doc-001', name: 'Dr. Mira Sample', specialty: 'Dermatology', city: 'Bengaluru', consultationFee: 450 },
  { id: 'doc-002', name: 'Dr. Kiran Example', specialty: 'Dermatology', city: 'Bengaluru', consultationFee: 500 },
  { id: 'doc-003', name: 'Dr. Noor Demo', specialty: 'Dermatology', city: 'Bengaluru', consultationFee: 750 },
  { id: 'doc-004', name: 'Dr. Dev Fixture', specialty: 'Cardiology', city: 'Bengaluru', consultationFee: 650 },
  { id: 'doc-005', name: 'Dr. Tara Placeholder', specialty: 'Dermatology', city: 'Mumbai', consultationFee: 400 },
];

const availability = new Map([
  ['doc-001', new Map([['2030-01-15', ['09:00', '10:30']], ['2030-01-16', ['14:00']]])],
  ['doc-002', new Map([['2030-01-15', ['11:00']]])],
]);

function normalize(value) {
  return value.trim().toLowerCase();
}

export const builtinHandlers = new Map([
  ['search_doctors', ({ specialty, city, maxFee }) => {
    const requestedSpecialty = normalize(specialty);
    const requestedCity = normalize(city);
    return {
      doctors: doctors.filter((doctor) => normalize(doctor.specialty) === requestedSpecialty
        && normalize(doctor.city) === requestedCity && doctor.consultationFee <= maxFee),
    };
  }],
  ['check_availability', ({ doctorId, date }) => {
    if (!doctors.some(({ id }) => id === doctorId)) {
      throw new ToolExecutionError('DOCTOR_NOT_FOUND', 'Doctor is not in the fictional dataset.');
    }
    return { doctorId, date, slots: availability.get(doctorId)?.get(date) ?? [] };
  }],
]);
