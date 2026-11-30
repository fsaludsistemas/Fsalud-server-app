import { z } from 'zod';

const FactorEventoPuntajeSchema = z.object({
  puntos_evento: z.number().nonnegative().optional(),
  total_acumulado: z.number().nonnegative().optional()
});

const FactoresPuntajeSchema = z.object({
  titulos_universitarios: FactorEventoPuntajeSchema,
  categoria: FactorEventoPuntajeSchema,
  experiencia_calificada: FactorEventoPuntajeSchema,
  productividad_academica: FactorEventoPuntajeSchema,
  direccion_academico_administrativas: FactorEventoPuntajeSchema
});

const SoporteEventoSchema = z.object({
  acta_ccs: z.string(),
  fecha: z.string(),
  correo_presidente: z.string().email('Debe ser un correo válido'),
  firma_presidente_url: z.string().optional(),
  url_documento_acta: z.string().optional()
});

const EventoCredencialesSchema = z.object({
  numero_evento: z.number().int().positive(),
  clase: z.enum(['1', '2', '3', '4', '5']).or(z.string()),
  dedicacion:  z.enum(['TC', 'MT', 'HC', 'T.C.', 'M.T.', 'H.C.']).or(z.string()),
  categoria: z.enum(['A', 'B', 'C', 'D']).optional(),
  factores_puntaje: FactoresPuntajeSchema.optional(),
  puntos_evento: z.number().nonnegative().optional(),
  total_acumulado: z.number().nonnegative().optional(),
  soporte: SoporteEventoSchema,
});

const ResumenPuntosSchema = z.object({
  titulos_universitarios: z.number(),
  categoria: z.number(),
  experiencia_calificada: z.number(),
  productividad_academica: z.number(),
  direccion_academico_administrativas: z.number(),
  total_acumulado: z.number().nonnegative(),
  puntos_totales: z.number().nonnegative().optional(),
  fecha_ultima_actualizacion: z.string()
});

const TituloPregradoSchema = z.object({
  id: z.string(),
  evento_no: z.number().int().positive(),
  fecha_inicio: z.string(),
  fecha_fin: z.string(),
  titulo: z.string(),
  tipo_pregrado: z.enum(['MEDICINA_O_MUSICA', 'OTROS_PROFESIONALES']),
  institucion_lugar: z.string(),
  fecha_grado: z.string(),
  puntos: z.number().optional(),
  acumulado: z.number().optional(),
  url_soporte: z.string().optional(),
});

const DireccionAcademicoAdministrativasSchema = z.object({
  id: z.string(),
  evento_no: z.number().int().positive(),
  fecha_inicio: z.string(),
  fecha_fin: z.string(),
  cargo: z.string(),
  dedicacion: z.enum(['TC', 'MT', 'HC', 'T.C.', 'M.T.', 'H.C.']).or(z.string()),
  institucion_lugar: z.string(),
  concepto: z.string(),
  puntos_anio: z.number().nonnegative().optional(),
  meses_cumplidos: z.number().int().nonnegative().optional(),
  puntos: z.number().nonnegative().optional(),
  acumulado: z.number().optional(),
  total_con_tope: z.number().optional(),
  url_soporte: z.string().optional()
});

const TituloPosgradoSchema = z.object({
  id: z.string(),
  evento_no: z.number().int().positive(),
  fecha_inicio: z.string(),
  fecha_fin: z.string(),
  titulo: z.string(),
  tipo_posgrado: z.enum(['ESPECIALIZACION', 'ESPECIALIZACION_CLINICA', 'MAESTRIA', 'DOCTORADO']),
  institucion_lugar: z.string(),
  fecha_grado: z.string(),
  puntos: z.number().optional(),
  acumulado: z.number().optional(),
  url_soporte: z.string().optional(),
});

const TitulosUniversitariosSchema = z.object({
  pregrado: z.array(TituloPregradoSchema).default([]),
  posgrado: z.array(TituloPosgradoSchema).default([])
});

const HistorialCategoriaSchema = z.object({
  id: z.string().optional(),
  inclusion_no: z.number().int().positive(),
  fecha: z.string(),
  categoria: z.enum(['A', 'B', 'C', 'D']),
  puntos: z.number().optional(),
  url_soporte: z.string().optional(),
});

const ExperienciaTiempoParcialSchema = z.object({
  id: z.string(),
  inclusion_no: z.number().int().positive(),
  fecha_inicio: z.string(),
  fecha_fin: z.string(),
  cargo: z.string(),
  tipo_experiencia: z.enum(['INVESTIGACION', 'DOCENCIA', 'DIRECCION', 'OTRA_PROFESIONAL']),
  codigo_dedicacion: z.enum(['1', '2']),
  institucion_lugar: z.string(),
  anios_o_meses: z.string().optional(),
  puntos_anio: z.number().optional(),
  puntos: z.number().optional(),
  total_acumulado: z.number().optional(),
  total_con_tope: z.number().optional(),
  url_soporte: z.string().optional(),
});

const ExperienciaHoraCatedraSchema = z.object({
  id: z.string(),
  evento_no: z.number().int().positive(),
  fecha_inicio: z.string(),
  fecha_fin: z.string(),
  institucion_lugar: z.string(),
  puntos_h_s_s: z.number().optional(),
  total_h_s_s_periodo: z.number().optional(),
  puntos: z.number().optional(),
  total_acumulado: z.number().optional(),
  total_con_tope: z.number().optional(),
  url_soporte: z.string().optional(),
});

const ExperienciaCalificadaSchema = z.object({
  tiempo_parcial: z.array(ExperienciaTiempoParcialSchema).default([]),
  hora_catedra: z.array(ExperienciaHoraCatedraSchema).default([])
});

const ProductividadAcademicaSchema = z.object({
  id: z.string(),
  inclusion_no: z.number().int().positive(),
  trabajo_no: z.number().int().positive(),
  titulo: z.string(),
  publicacion_detalle: z.string(),
  numero_autores: z.number().int().min(1),
  clase: z.string().optional(),
  tipo_texto: z.enum(['L', 'AL', 'Ar', 'T']).optional(),
  articulo_revista: z.string().optional(),
  libro: z.number().optional(),
  puntaje_acumulado: z.number().optional(),
  url_soporte: z.string().optional(),
});

const PremioPatenteBaseSchema = z.object({
  id: z.string(),
  evento_no: z.number().int().positive(),
  descripcion: z.string(),
  fecha: z.string(),
  puntaje_parcial: z.number().optional(),
  puntaje_acumulado: z.number().optional(),
  url_soporte: z.string().optional(),
});

const PremioPatenteSchema = z.discriminatedUnion('tipo', [
  PremioPatenteBaseSchema.extend({
    tipo: z.literal('PREMIO'),
    premio_no: z.number().int().positive()
  }),
  PremioPatenteBaseSchema.extend({
    tipo: z.literal('PATENTE'),
    patente_no: z.number().int().positive()
  })
]);

const PremioPatenteEventoSchema = z.discriminatedUnion('tipo', [
  PremioPatenteBaseSchema.omit({ evento_no: true }).extend({
    tipo: z.literal('PREMIO'),
    premio_no: z.number().int().positive()
  }),
  PremioPatenteBaseSchema.omit({ evento_no: true }).extend({
    tipo: z.literal('PATENTE'),
    patente_no: z.number().int().positive()
  })
]);

const DocenciaDestacadaSchema = z.object({
  id: z.string(),
  evento_no: z.number().int().positive(),
  semestre: z.number().int().min(1).max(2),
  anio: z.number().int(),
  asignatura: z.string(),
  fecha_solicitud: z.string(),
  puntos_evento: z.number().optional(),
  acumulado_puntos: z.number().optional(),
  url_soporte: z.string().optional(),
});

const ExtensionDestacadaSchema = z.object({
  id: z.string(),
  evento_no: z.number().int().positive(),
  semestre: z.number().int().min(1).max(2).optional(),
  anio: z.number().int().optional(),
  actividad: z.string(),
  fecha_solicitud: z.string().optional(),
  puntos_evento: z.number().optional(),
  acumulado_puntos: z.number().optional(),
  url_soporte: z.string().optional(),
});

const CrearEventoCredencialSchema = z.object({
  evento: EventoCredencialesSchema.omit({ numero_evento: true }),
  titulos_universitarios: z.object({
    pregrado: z.array(TituloPregradoSchema.omit({ evento_no: true })).default([]),
    posgrado: z.array(TituloPosgradoSchema.omit({ evento_no: true })).default([])
  }).default({ pregrado: [], posgrado: [] }),
  historial_categoria: z.array(
    HistorialCategoriaSchema.omit({ inclusion_no: true })
  ).default([]),
  experiencia_calificada: z.object({
    tiempo_parcial: z.array(
      ExperienciaTiempoParcialSchema.omit({ inclusion_no: true })
    ).default([]),
    hora_catedra: z.array(
      ExperienciaHoraCatedraSchema.omit({ evento_no: true })
    ).default([])
  }).default({ tiempo_parcial: [], hora_catedra: [] }),
  productividad_academica: z.array(
    ProductividadAcademicaSchema.omit({ inclusion_no: true })
  ).default([]),
  direccion_academico_administrativas: z.array(DireccionAcademicoAdministrativasSchema.omit({ evento_no: true })).default([]),
  premios_y_patentes: z.array(
    PremioPatenteEventoSchema
  ).default([]),
  docencia_destacada: z.array(
    DocenciaDestacadaSchema.omit({ evento_no: true })
  ).default([]),
  extension_destacada: z.array(
    ExtensionDestacadaSchema.omit({ evento_no: true })
  ).default([])
});

const CredencialesSchema = z.object({
  profesor_id: z.string().min(1, 'El ID del profesor es obligatorio'),
  resumen_puntos: ResumenPuntosSchema.optional(),
  ultimo_numero_evento: z.number().int().nonnegative().default(0),
  eventos_credenciales: z.array(EventoCredencialesSchema).default([]),
  titulos_universitarios: TitulosUniversitariosSchema.default({ pregrado: [], posgrado: [] }),
  historial_categoria: z.array(HistorialCategoriaSchema).default([]),
  experiencia_calificada: ExperienciaCalificadaSchema.default({
    tiempo_parcial: [],
    hora_catedra: []
  }),
  productividad_academica: z.array(ProductividadAcademicaSchema).default([]),
  direccion_academico_administrativas: z.array(DireccionAcademicoAdministrativasSchema).default([]),
  premios_y_patentes: z.array(PremioPatenteSchema).default([]),
  docencia_destacada: z.array(DocenciaDestacadaSchema).default([]),
  extension_destacada: z.array(ExtensionDestacadaSchema).default([])
});

const UpdateCredencialesSchema = z.object({
  resumen_puntos: ResumenPuntosSchema.optional(),
  eventos_credenciales: z.array(EventoCredencialesSchema).optional(),
  titulos_universitarios: z.object({
    pregrado: z.array(TituloPregradoSchema).optional(),
    posgrado: z.array(TituloPosgradoSchema).optional()
  }).optional(),
  historial_categoria: z.array(HistorialCategoriaSchema).optional(),
  experiencia_calificada: z.object({
    tiempo_parcial: z.array(ExperienciaTiempoParcialSchema).optional(),
    hora_catedra: z.array(ExperienciaHoraCatedraSchema).optional()
  }).optional(),
  productividad_academica: z.array(ProductividadAcademicaSchema).optional(),
  direccion_academico_administrativas: z.array(DireccionAcademicoAdministrativasSchema).optional(),
  premios_y_patentes: z.array(PremioPatenteSchema).optional(),
  docencia_destacada: z.array(DocenciaDestacadaSchema).optional(),
  extension_destacada: z.array(ExtensionDestacadaSchema).optional()
});

const FirmaPresidenteSchema = z.object({
  firma_presidente_url: z.string().url('Debe ser una URL válida')
});

const createCredenciales = (data) => {
  const validData = CredencialesSchema.parse(data);
  const now = new Date().toISOString();
  return {
    ...validData,
    updatedAt: now,
    createdAt: new Date().toISOString()
  };
};

export {
  CredencialesSchema,
  UpdateCredencialesSchema,
  FirmaPresidenteSchema,
  CrearEventoCredencialSchema,
  createCredenciales,
  EventoCredencialesSchema,
  TituloPregradoSchema,
  TituloPosgradoSchema,
  HistorialCategoriaSchema,
  ExperienciaTiempoParcialSchema,
  ExperienciaHoraCatedraSchema,
  ProductividadAcademicaSchema,
  DireccionAcademicoAdministrativasSchema,
  PremioPatenteSchema,
  DocenciaDestacadaSchema,
  ExtensionDestacadaSchema
};
