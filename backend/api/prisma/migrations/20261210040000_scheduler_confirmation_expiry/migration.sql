-- Una cancelación automática se registra sin suplantar a un empleado o cliente.
ALTER TABLE "SchedulerAppointmentStateHistory" DROP CONSTRAINT "scheduler_appointment_single_actor";
ALTER TABLE "SchedulerAppointmentStateHistory" ADD CONSTRAINT "scheduler_appointment_single_actor"
  CHECK (num_nonnulls("actorUserId","actorCustomerId") = 1 OR
    (num_nonnulls("actorUserId","actorCustomerId") = 0 AND COALESCE(
      "fromStatus"='WAITING' AND "toStatus"='CANCELED' AND reason='Confirmación enviada sin respuesta; la cita terminó sin asistencia.',false)));
