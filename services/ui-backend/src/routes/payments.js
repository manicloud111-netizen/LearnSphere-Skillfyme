
import { Router } from 'express';
import { clients } from '../utils/serviceClient.js';

export const paymentsRouter = Router();

// Create payment intent using trusted Course Catalog prices
paymentsRouter.post('/intent', async (req, res, next) => {
  try {
    const { courseIds } = req.body;

    if (
      !Array.isArray(courseIds) ||
      courseIds.length === 0 ||
      courseIds.some((id) => typeof id !== 'string' || !id.trim()) ||
      new Set(courseIds).size !== courseIds.length
    ) {
      return res.status(400).json({
        error: 'A valid, unique courseIds array is required',
      });
    }

    const courses = await Promise.all(
      courseIds.map(async (courseId) => {
        const { data } = await clients.courseCatalog.get(
          `/api/v1/courses/${encodeURIComponent(courseId)}`
        );

        const course = data.course ?? data;
        const price = Number(course?.price);

        if (
          !course ||
          course.status !== 'published' ||
          !Number.isFinite(price) ||
          price < 0
        ) {
          throw new Error(`Invalid or unavailable course: ${courseId}`);
        }

        return {
          courseId,
          title: course.title,
          price,
          currency: course.currency || 'USD',
        };
      })
    );

    const currencies = [
      ...new Set(courses.map((course) => course.currency)),
    ];

    if (currencies.length !== 1) {
      return res.status(400).json({
        error: 'Courses must use the same currency',
      });
    }

    const amount =
      Math.round(
        courses.reduce((total, course) => total + course.price, 0) * 100
      ) / 100;

    // Free courses do not require payment
    if (amount === 0) {
      return res.json({
        requiresPayment: false,
        amount: 0,
        currency: currencies[0],
        courseIds,
      });
    }

    const { data } = await clients.payment.post(
      '/api/v1/payments/intent',
      {
        userId: req.user.sub,
        amount,
        currency: currencies[0],
        items: courses,
      }
    );

    res.status(201).json({
      ...data,
      requiresPayment: true,
      courseIds,
    });
  } catch (err) {
    next(err);
  }
});

// Confirm demo payment
paymentsRouter.post('/:id/confirm', async (req, res, next) => {
  try {
    const { data } = await clients.payment.post(
      `/api/v1/payments/${req.params.id}/confirm`,
      {
        userId: req.user.sub,
      }
    );

    res.json(data);
  } catch (err) {
    next(err);
  }
});

// Payment history
paymentsRouter.get('/history', async (req, res, next) => {
  try {
    const { data } = await clients.payment.get(
      `/api/v1/payments/user/${req.user.sub}`
    );

    res.json(data);
  } catch (err) {
    next(err);
  }
});
