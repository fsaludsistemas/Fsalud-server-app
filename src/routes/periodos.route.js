import { Router } from 'express';
import {
  createPeriodosController,
  deletePeriodoController,
  getPeriodoByIdController,
  getPeriodosController,
  updatePeriodoController
} from '../controllers/periodosController.js';
import { requireRoles } from '../Middlewares/requireRoles.js';

const router = Router();

router.post('/', requireRoles('SISTEMAS'), createPeriodosController);
router.get('/', getPeriodosController);
router.get('/:id', getPeriodoByIdController);
router.put('/:id', updatePeriodoController);
router.delete('/:id', deletePeriodoController);

export default router;
