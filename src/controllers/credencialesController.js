import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  runTransaction,
  setDoc,
  updateDoc
} from '../config/firestoreRest.js';
import { z } from 'zod';
import { db } from '../config/firebase.js';
import {
  createCredenciales,
  CrearEventoCredencialSchema,
  UpdateCredencialesSchema,
  FirmaPresidenteSchema
} from '../models/CredencialesModels.js';
import PuntajeService from '../Services/PuntajeService.js';
import { enviarNotificacionFirma } from '../Services/emailService.js';
import { actualizarCredenciales } from '../Services/estadisticasService.js';

const credencialesCollection = collection(db, 'credenciales');
const profesoresCollection = collection(db, 'profesores');
const usuariosCollection = collection(db, 'usuarios');
const RESTRINGIR_EDICION_24H = process.env.CREDENCIALES_RESTRINGIR_EDICION_24H === 'true';
const CREDENCIALES_EDITABLES_DURANTE_MS = 24 * 60 * 60 * 1000;

// Fallback para los registros actuales, que solo almacenan el correo del presidente.
const nombreDesdeCorreo = (correo) => {
  const parteLocal = correo.split('@')[0] || 'Presidente';
  return parteLocal
    .replace(/[._-]+/g, ' ')
    .replace(/\d+/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((parte) => parte.charAt(0).toUpperCase() + parte.slice(1).toLowerCase())
    .join(' ') || 'Presidente';
};

const handleError = (res, error) => {
  if (error instanceof z.ZodError) {
    return res.status(400).json({
      message: 'Error de validacion',
      errors: error.issues
    });
  }

  return res.status(500).json({
    message: 'Error interno del servidor',
    error: error.message
  });
};

const validateProfesor = async (profesorId) => {
  const profesorRef = doc(profesoresCollection, profesorId);
  const profesorDoc = await getDoc(profesorRef);

  if (!profesorDoc.exists()) {
    const err = new Error('El profesor asociado no existe');
    err.statusCode = 400;
    throw err;
  }
};

const toResponse = (docSnap) => ({
  id: docSnap.id,
  ...docSnap.data()
});

const getNextEventNumber = (data) => {
  const storedNumber = Number.isInteger(data.ultimo_numero_evento)
    ? data.ultimo_numero_evento
    : 0;
  const highestEventNumber = (data.eventos_credenciales || []).reduce(
    (highest, event) => Math.max(highest, event.numero_evento || 0),
    0
  );
  return Math.max(storedNumber, highestEventNumber) + 1;
};

const validateEditWindow = (data) => {
  if (!RESTRINGIR_EDICION_24H) return;
  const createdAt = new Date(data.createdAt).getTime();
  const editWindowExpired = !Number.isFinite(createdAt)
    || Date.now() - createdAt > CREDENCIALES_EDITABLES_DURANTE_MS;

  if (editWindowExpired) {
    const error = new Error(
      'Las credenciales solo pueden editarse durante las primeras 24 horas'
    );
    error.statusCode = 403;
    throw error;
  }
};

const addEventNumberToFactors = (payload, eventNumber) => ({
  titulos_universitarios: {
    pregrado: payload.titulos_universitarios.pregrado.map((item) => ({
      ...item,
      evento_no: eventNumber
    })),
    posgrado: payload.titulos_universitarios.posgrado.map((item) => ({
      ...item,
      evento_no: eventNumber
    }))
  },
  historial_categoria: payload.historial_categoria.map((item) => ({
    ...item,
    inclusion_no: eventNumber
  })),
  experiencia_calificada: {
    tiempo_parcial: payload.experiencia_calificada.tiempo_parcial.map((item) => ({
      ...item,
      inclusion_no: eventNumber
    })),
    hora_catedra: payload.experiencia_calificada.hora_catedra.map((item) => ({
      ...item,
      evento_no: eventNumber
    }))
  },
  productividad_academica: payload.productividad_academica.map((item) => ({
    ...item,
    inclusion_no: eventNumber
  })),
  direccion_academico_administrativas: payload.direccion_academico_administrativas.map((item) => ({
    ...item,
    evento_no: eventNumber
  })),
  premios_y_patentes: payload.premios_y_patentes.map((item) => ({
    ...item,
    evento_no: eventNumber
  })),
  docencia_destacada: payload.docencia_destacada.map((item) => ({
    ...item,
    evento_no: eventNumber
  })),
  extension_destacada: payload.extension_destacada.map((item) => ({
    ...item,
    evento_no: eventNumber
  }))
});

const validateEventReferences = (data) => {
  const eventNumbers = (data.eventos_credenciales || []).map(
    (event) => event.numero_evento
  );
  const uniqueEventNumbers = new Set(eventNumbers);

  if (uniqueEventNumbers.size !== eventNumbers.length) {
    const error = new Error(
      'No puede haber eventos credenciales con el mismo numero_evento'
    );
    error.statusCode = 400;
    throw error;
  }

  const references = [
    ...(data.titulos_universitarios?.pregrado || []).map((item) => item.evento_no),
    ...(data.titulos_universitarios?.posgrado || []).map((item) => item.evento_no),
    ...(data.historial_categoria || []).map((item) => item.inclusion_no),
    ...(data.experiencia_calificada?.tiempo_parcial || []).map((item) => item.inclusion_no),
    ...(data.experiencia_calificada?.hora_catedra || []).map((item) => item.evento_no),
    ...(data.productividad_academica || []).map((item) => item.inclusion_no),
    ...(data.direccion_academico_administrativas || []).map((item) => item.evento_no),
    ...(data.premios_y_patentes || []).map((item) => item.evento_no),
    ...(data.docencia_destacada || []).map((item) => item.evento_no),
    ...(data.extension_destacada || []).map((item) => item.evento_no)
  ];
  const invalidReference = references.find(
    (reference) => !uniqueEventNumbers.has(reference)
  );

  if (invalidReference !== undefined) {
    const error = new Error(
      `El evento ${invalidReference} no existe en eventos_credenciales`
    );
    error.statusCode = 400;
    throw error;
  }

  const direcciones = [...(data.direccion_academico_administrativas || [])]
    .map((registro) => ({
      ...registro,
      inicio: new Date(registro.fecha_inicio),
      fin: new Date(registro.fecha_fin)
    }))
    .sort((a, b) => a.inicio - b.inicio);

  let ultimoFin;
  for (const actual of direcciones) {
    if (
      Number.isNaN(actual.inicio.getTime()) ||
      Number.isNaN(actual.fin.getTime()) ||
      actual.fin < actual.inicio
    ) {
      const error = new Error(
        'Las fechas de dirección académico-administrativa no son válidas'
      );
      error.statusCode = 400;
      throw error;
    }

    if (ultimoFin && actual.inicio <= ultimoFin) {
      const error = new Error(
        'No puede haber dos cargos de dirección académico-administrativa durante el mismo periodo'
      );
      error.statusCode = 400;
      throw error;
    }

    if (!ultimoFin || actual.fin > ultimoFin) ultimoFin = actual.fin;
  }
};

export const createCredencialesController = async (req, res) => {
  try {
    const payload = createCredenciales(req.body);
    validateEventReferences(payload);
    await validateProfesor(payload.profesor_id);

    const credencialesRef = doc(credencialesCollection, payload.profesor_id);
    const existentDoc = await getDoc(credencialesRef);

    if (existentDoc.exists()) {
      return res.status(409).json({
        message: 'Ya existen credenciales para ese profesor'
      });
    }

    const credencialesCalculadas = PuntajeService.procesarCredenciales(payload);

    await setDoc(credencialesRef, credencialesCalculadas);
    await actualizarCredenciales({}, credencialesCalculadas);
    const createdDoc = await getDoc(credencialesRef);
    return res.status(201).json(toResponse(createdDoc));
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    return handleError(res, error);
  }
};

export const getCredencialesController = async (_req, res) => {
  try {
    const snapshot = await getDocs(credencialesCollection);
    const credenciales = snapshot.docs.map(toResponse);
    return res.status(200).json(credenciales);
  } catch (error) {
    return handleError(res, error);
  }
};

export const getCredencialesByProfesorController = async (req, res) => {
  try {
    const { profesorId } = req.params;
    const credencialesRef = doc(credencialesCollection, profesorId);
    const credencialesDoc = await getDoc(credencialesRef);

    if (!credencialesDoc.exists()) {
      return res.status(404).json({ message: 'Credenciales no encontradas' });
    }

    return res.status(200).json(toResponse(credencialesDoc));
  } catch (error) {
    return handleError(res, error);
  }
};

export const getProximoEventoController = async (req, res) => {
  try {
    const { profesorId } = req.params;
    const credencialesRef = doc(credencialesCollection, profesorId);
    const credencialesDoc = await getDoc(credencialesRef);

    if (!credencialesDoc.exists()) {
      return res.status(404).json({ message: 'Credenciales no encontradas' });
    }

    const data = credencialesDoc.data();
    const ultimoNumeroEvento = Math.max(
      getNextEventNumber(data) - 1,
      0
    );

    return res.status(200).json({
      ultimo_numero_evento: ultimoNumeroEvento,
      proximo_numero_evento: ultimoNumeroEvento + 1
    });
  } catch (error) {
    return handleError(res, error);
  }
};

export const createEventoCredencialController = async (req, res) => {
  try {
    const { profesorId } = req.params;
    const payload = CrearEventoCredencialSchema.parse(req.body);
    const credencialesRef = doc(credencialesCollection, profesorId);
    const existingCredenciales = await getDoc(credencialesRef);
    if (!existingCredenciales.exists()) {
      return res.status(404).json({ message: 'Credenciales no encontradas' });
    }
    const correoPresidente = payload.evento.soporte.correo_presidente.toLowerCase().trim();
    const usuarioSnapshot = await getDocs(query(usuariosCollection, where('email', '==', correoPresidente)));
    const nombrePresidente = nombreDesdeCorreo(correoPresidente);
    if (usuarioSnapshot.empty) {
      const now = new Date().toISOString();
      await addDoc(usuariosCollection, {
        email: correoPresidente,
        permiso: 'PRESIDENTE',
        estado: 'ACTIVO',
        createdAt: now,
        updatedAt: now
      });
    } else if (usuarioSnapshot.docs[0].data().permiso !== 'PRESIDENTE') {
      return res.status(409).json({ message: 'El correo del presidente ya está registrado con otro permiso' });
    }

    let previousData;
    let calculatedData;

    await runTransaction(db, async (transaction) => {
      const credencialesDoc = await transaction.get(credencialesRef);

      if (!credencialesDoc.exists()) {
        const err = new Error('Credenciales no encontradas');
        err.statusCode = 404;
        throw err;
      }

      const currentData = credencialesDoc.data();
      previousData = currentData;
      const numeroEvento = getNextEventNumber(currentData);
      const factores = addEventNumberToFactors(payload, numeroEvento);
      const mergedData = {
        ...currentData,
        ultimo_numero_evento: numeroEvento,
        eventos_credenciales: [
          ...(currentData.eventos_credenciales || []),
          { ...payload.evento, numero_evento: numeroEvento }
        ],
        titulos_universitarios: {
          ...(currentData.titulos_universitarios || {}),
          pregrado: [
            ...(currentData.titulos_universitarios?.pregrado || []),
            ...factores.titulos_universitarios.pregrado
          ],
          posgrado: [
            ...(currentData.titulos_universitarios?.posgrado || []),
            ...factores.titulos_universitarios.posgrado
          ]
        },
        historial_categoria: [
          ...(currentData.historial_categoria || []),
          ...factores.historial_categoria
        ],
        experiencia_calificada: {
          ...(currentData.experiencia_calificada || {}),
          tiempo_parcial: [
            ...(currentData.experiencia_calificada?.tiempo_parcial || []),
            ...factores.experiencia_calificada.tiempo_parcial
          ],
          hora_catedra: [
            ...(currentData.experiencia_calificada?.hora_catedra || []),
            ...factores.experiencia_calificada.hora_catedra
          ]
        },
        productividad_academica: [
          ...(currentData.productividad_academica || []),
          ...factores.productividad_academica
        ],
        direccion_academico_administrativas: [
          ...(currentData.direccion_academico_administrativas || []),
          ...factores.direccion_academico_administrativas
        ],
        premios_y_patentes: [
          ...(currentData.premios_y_patentes || []),
          ...factores.premios_y_patentes
        ],
        docencia_destacada: [
          ...(currentData.docencia_destacada || []),
          ...factores.docencia_destacada
        ],
        extension_destacada: [
          ...(currentData.extension_destacada || []),
          ...factores.extension_destacada
        ]
      };

      calculatedData = PuntajeService.procesarCredenciales(mergedData);
      transaction.update(credencialesRef, {
        ...calculatedData,
        updatedAt: new Date().toISOString()
      });
    });

    // Actualiza solo los contadores afectados por el evento agregado.
    // No reconstruye las estadísticas completas.
    await actualizarCredenciales(previousData, calculatedData);

    const updatedDoc = await getDoc(credencialesRef);
    const profesorDoc = await getDoc(doc(profesoresCollection, profesorId));
    const profesor = profesorDoc.exists() ? profesorDoc.data() : null;
    const numeroEvento = updatedDoc.data().ultimo_numero_evento;
    try {
      await enviarNotificacionFirma({
        correoPresidente,
        profesorId,
        numeroEvento,
        nombreProfesor: profesor ? `${profesor.nombres} ${profesor.apellidos}` : profesorId,
        nombrePresidente
      });
    } catch (emailError) {
      console.error('[email-firma-presidente]', emailError.message);
    }
    return res.status(201).json({
      numero_evento: numeroEvento,
      credenciales: toResponse(updatedDoc)
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    return handleError(res, error);
  }
};

export const addFirmaPresidenteController = async (req, res) => {
  try {
    if (req.usuario.permiso !== 'PRESIDENTE') {
      return res.status(403).json({ message: 'Solo un PRESIDENTE puede agregar la firma' });
    }
    const { profesorId, numeroEvento } = req.params;
    const { firma_presidente_url: firmaUrl } = FirmaPresidenteSchema.parse(req.body);
    const credencialesRef = doc(credencialesCollection, profesorId);
    const credencialesDoc = await getDoc(credencialesRef);
    if (!credencialesDoc.exists()) return res.status(404).json({ message: 'Credenciales no encontradas' });

    const data = credencialesDoc.data();
    const eventIndex = (data.eventos_credenciales || []).findIndex(
      (event) => String(event.numero_evento) === String(numeroEvento)
    );
    if (eventIndex === -1) return res.status(404).json({ message: 'Evento credencial no encontrado' });
    const event = data.eventos_credenciales[eventIndex];
    if (event.soporte.correo_presidente.toLowerCase() !== req.usuario.email.toLowerCase()) {
      return res.status(403).json({ message: 'No puede firmar este evento' });
    }

    const eventos = [...data.eventos_credenciales];
    eventos[eventIndex] = { ...event, soporte: { ...event.soporte, firma_presidente_url: firmaUrl } };
    await updateDoc(credencialesRef, { eventos_credenciales: eventos, updatedAt: new Date().toISOString() });
    return res.status(200).json({ message: 'Firma del presidente guardada correctamente' });
  } catch (error) {
    if (error instanceof z.ZodError) return handleError(res, error);
    return handleError(res, error);
  }
};

export const updateCredencialesController = async (req, res) => {
  try {
    const { profesorId } = req.params;
    const credencialesRef = doc(credencialesCollection, profesorId);
    const credencialesDoc = await getDoc(credencialesRef);

    if (!credencialesDoc.exists()) {
      return res.status(404).json({ message: 'Credenciales no encontradas' });
    }

    const updatePayload = UpdateCredencialesSchema.parse(req.body);
    if (Object.keys(updatePayload).length === 0) {
      return res.status(400).json({ message: 'No hay campos para actualizar' });
    }

    if (Object.prototype.hasOwnProperty.call(updatePayload, 'profesor_id')) {
      return res.status(400).json({
        message: 'No se permite actualizar profesor_id. Elimina y crea un nuevo registro.'
      });
    }

    const currentData = credencialesDoc.data();
    validateEditWindow(currentData);
    const mergedData = {
      ...currentData,
      ...updatePayload,
      titulos_universitarios: {
        ...currentData.titulos_universitarios,
        ...updatePayload.titulos_universitarios
      },
      experiencia_calificada: {
        ...currentData.experiencia_calificada,
        ...updatePayload.experiencia_calificada
      }
    };
    validateEventReferences(mergedData);
    const credencialesCalculadas = PuntajeService.procesarCredenciales(mergedData);

    await updateDoc(credencialesRef, {
      ...credencialesCalculadas,
      updatedAt: new Date().toISOString()
    });
    await actualizarCredenciales(currentData, credencialesCalculadas);
    const updatedDoc = await getDoc(credencialesRef);
    return res.status(200).json(toResponse(updatedDoc));
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    return handleError(res, error);
  }
};

export const deleteCredencialesController = async (req, res) => {
  try {
    const { profesorId } = req.params;
    const credencialesRef = doc(credencialesCollection, profesorId);
    const credencialesDoc = await getDoc(credencialesRef);

    if (!credencialesDoc.exists()) {
      return res.status(404).json({ message: 'Credenciales no encontradas' });
    }

    await deleteDoc(credencialesRef);
    await actualizarCredenciales(credencialesDoc.data(), {});
    return res.status(200).json({ message: 'Credenciales eliminadas correctamente' });
  } catch (error) {
    return handleError(res, error);
  }
};
