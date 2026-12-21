
import { Router } from 'express';
import { redis } from '../utils/redis.js';
import { clients } from '../utils/serviceClient.js';

export const cartRouter = Router();

function cartKey(userId) {
  return `cart:${userId}`;
}

// Get cart
cartRouter.get('/', async (req, res, next) => {
  try {
    const raw = await redis.get(cartKey(req.user.sub));
    const cart = raw
      ? JSON.parse(raw)
      : { items: [], total: 0, discount: 0 };

    res.json(cart);
  } catch (err) {
    next(err);
  }
});

// Add course to cart
cartRouter.post('/items', async (req, res, next) => {
  try {
    const { courseId } = req.body;

    if (typeof courseId !== 'string' || !courseId.trim()) {
      return res.status(400).json({
        error: 'Valid courseId is required',
      });
    }

    const key = cartKey(req.user.sub);
    const raw = await redis.get(key);
    const cart = raw
      ? JSON.parse(raw)
      : { items: [], total: 0, discount: 0 };

    const existing = cart.items.find(
      (item) => item.courseId === courseId
    );

    if (!existing) {
      cart.items.push({
        id: `ci-${Date.now()}`,
        courseId,
        title: req.body.title || 'Course',
        instructor: req.body.instructor || '',
        price: 0,
      });

      await redis.setEx(key, 3600, JSON.stringify(cart));
    }

    res.status(201).json(cart);
  } catch (err) {
    next(err);
  }
});

// Remove course from cart
cartRouter.delete('/items/:itemId', async (req, res, next) => {
  try {
    const key = cartKey(req.user.sub);
    const raw = await redis.get(key);

    if (!raw) {
      return res.json({ items: [], total: 0, discount: 0 });
    }

    const cart = JSON.parse(raw);

    cart.items = cart.items.filter(
      (item) => item.id !== req.params.itemId
    );

    cart.total = 0;
    cart.discount = 0;

    await redis.setEx(key, 3600, JSON.stringify(cart));

    res.json(cart);
  } catch (err) {
    next(err);
  }
});

// Checkout: verify trusted prices and payment before enrollment
cartRouter.post('/checkout', async (req, res, next) => {
  try {
    const userId = req.user.sub;
    const key = cartKey(userId);
    const raw = await redis.get(key);

    if (!raw) {
      return res.status(400).json({
        error: 'Your cart is empty',
      });
    }

    const cart = JSON.parse(raw);

    if (!Array.isArray(cart.items) || cart.items.length === 0) {
      return res.status(400).json({
        error: 'Your cart is empty',
      });
    }

    const courseIds = cart.items.map((item) => item.courseId);

    if (
      courseIds.some((id) => typeof id !== 'string' || !id.trim()) ||
      new Set(courseIds).size !== courseIds.length
    ) {
      return res.status(400).json({
        error: 'Cart contains invalid or duplicate courses',
      });
    }

    // Fetch authoritative course details and prices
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

    const total =
      Math.round(
        courses.reduce((sum, course) => sum + course.price, 0) * 100
      ) / 100;

    // Paid courses require a completed payment belonging to this user
    if (total > 0) {
      const { data } = await clients.payment.get(
        `/api/v1/payments/user/${encodeURIComponent(userId)}`
      );

      const payments = data.payments || [];
      const payment = payments.find(
        (item) => item.id === req.body.paymentId
      );

      if (
        !payment ||
        payment.status !== 'completed' ||
        payment.provider !== 'demo'
      ) {
        return res.status(402).json({
          error: 'A confirmed demo payment is required',
        });
      }

      const paidItems = Array.isArray(payment.items)
        ? payment.items
        : [];

      const paidCourseIds = paidItems
        .map((item) => item.courseId)
        .sort();

      const expectedCourseIds = [...courseIds].sort();

      const sameCourses =
        paidCourseIds.length === expectedCourseIds.length &&
        paidCourseIds.every(
          (id, index) => id === expectedCourseIds[index]
        );

      const paidAmount = Number(payment.amount);

      if (
        !sameCourses ||
        !Number.isFinite(paidAmount) ||
        Math.round(paidAmount * 100) !== Math.round(total * 100) ||
        payment.currency !== currencies[0]
      ) {
        return res.status(402).json({
          error: 'Payment amount or course details do not match the cart',
        });
      }
    }

    // Create enrollments only after payment verification
    const results = await Promise.allSettled(
      courseIds.map((courseId) =>
        clients.enrollment.post('/api/v1/enrollments', {
          userId,
          courseId,
        })
      )
    );

    const failed = results
      .map((result, index) => ({
        result,
        courseId: courseIds[index],
      }))
      .filter((item) => item.result.status === 'rejected');

    if (failed.length > 0) {
      return res.status(502).json({
        success: false,
        message: 'Some enrollments failed. Your cart has been retained.',
        enrolledCourses: results
          .map((result, index) =>
            result.status === 'fulfilled' ? courseIds[index] : null
          )
          .filter(Boolean),
        failedCourses: failed.map((item) => item.courseId),
      });
    }

    // Clear cart only after all enrollments succeed
    await redis.del(key);

    res.json({
      success: true,
      demoMode: total > 0,
      enrolledCourses: courseIds,
      total,
      currency: currencies[0],
    });
  } catch (err) {
    next(err);
  }
});
