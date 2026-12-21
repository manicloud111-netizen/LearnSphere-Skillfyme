
import { Router } from 'express';
import { clients } from '../utils/serviceClient.js';

export const enrollmentsRouter = Router();

// Create an enrollment.
enrollmentsRouter.post('/', async (req, res, next) => {
  try {
    const { data } = await clients.enrollment.post(
      '/api/v1/enrollments',
      {
        ...req.body,
        totalLessons,
        userId: req.user.sub,
      }
    );

    res.status(201).json(data);
  } catch (err) {
    next(err);
  }
});

// Get current user's enrollments.
enrollmentsRouter.get('/me', async (req, res, next) => {
  try {
    const { data } = await clients.enrollment.get(
      `/api/v1/enrollments/user/${req.user.sub}`
    );

    const enrollments =
      data.enrollments ?? (Array.isArray(data) ? data : []);

    const enriched = await Promise.all(
      enrollments.map(async (enrollment) => {
        try {
          const { data: course } =
            await clients.courseCatalog.get(
              `/api/v1/courses/${enrollment.courseId}`
            );

          return {
            ...enrollment,
            course: {
              title:
                course.title ||
                course.name ||
                `Course ${enrollment.courseId}`,
              durationHours:
                course.durationHours || course.duration || 0,
              category: course.category || '',
              thumbnail: course.thumbnail || '',
            },
          };
        } catch {
          return {
            ...enrollment,
            course: {
              title: `Course ${enrollment.courseId}`,
              durationHours: 0,
            },
          };
        }
      })
    );

    res.json({ enrollments: enriched });
  } catch (err) {
    next(err);
  }
});

// Save lesson progress and issue certificate details.
enrollmentsRouter.patch('/:id/progress', async (req, res, next) => {
  try {
    const { data: enrollmentData } =
      await clients.enrollment.get(
        `/api/v1/enrollments/user/${req.user.sub}`
      );

    const enrollments =
      enrollmentData.enrollments ??
      (Array.isArray(enrollmentData) ? enrollmentData : []);

    const enrollment = enrollments.find(
      (item) => item.id === req.params.id
    );

    if (!enrollment) {
      return res.status(404).json({
        error: 'Enrollment not found',
      });
    }

    const { data: course } =
      await clients.courseCatalog.get(
        `/api/v1/courses/${enrollment.courseId}`
      );

    const modules = Array.isArray(course.modules) ? course.modules : [];
    const validLessonIds = modules.flatMap((module, moduleIndex) => {
      const detailedLessons = Array.isArray(module.lessonContent) && module.lessonContent.length > 0;
      if (detailedLessons) {
        return module.lessonContent.map((lesson, topicIndex) =>
          String(lesson._id || lesson.id || `${moduleIndex}-${String(lesson.slug || topicIndex)}`)
        );
      }
      return (Array.isArray(module.topics) ? module.topics : []).map((_, topicIndex) => `${moduleIndex}-${topicIndex}`);
    });
    const totalLessons = validLessonIds.length;
    if (!Array.isArray(req.body.completedLessons)) {
      return res.status(400).json({ error: "Submit completed lesson IDs to update progress" });
    }
    if (totalLessons === 0) {
      return res.status(400).json({ error: "Course has no available lessons" });
    }
    const completedLessons = [...new Set(req.body.completedLessons.map(String))];
    const validLessonSet = new Set(validLessonIds);
    const invalidLessons = completedLessons.filter((lessonId) => !validLessonSet.has(lessonId));
    if (invalidLessons.length > 0) {
      return res.status(400).json({ error: "One or more completed lesson IDs do not belong to this course" });
    }
    const learnerName = req.user.name || "Learner";

    const courseName =
      course.title ||
      course.name ||
      `Course ${enrollment.courseId}`;

    const { data } = await clients.enrollment.patch(
      `/api/v1/enrollments/${req.params.id}/progress`,
      {
        ...req.body,
        totalLessons,
        userId: req.user.sub,
        learnerName,
        courseName,
      }
    );

    res.json(data);
  } catch (err) {
    next(err);
  }
});

// Get certificates for the logged-in user.
enrollmentsRouter.get('/certificates/me', async (req, res, next) => {
  try {
    const { data } = await clients.enrollment.get(
      `/api/v1/certificates/user/${req.user.sub}`
    );

    res.json({
      certificates: data.certificates || [],
    });
  } catch (err) {
    next(err);
  }
});

// Download a certificate PDF.
enrollmentsRouter.get(
  '/certificates/:id/download',
  async (req, res, next) => {
    try {
      const response = await clients.enrollment.get(
        `/api/v1/certificates/${req.params.id}/download`,
        {
          params: {
            userId: req.user.sub,
          },
          responseType: 'arraybuffer',
        }
      );

      res.setHeader('Content-Type', 'application/pdf');

      res.setHeader(
        'Content-Disposition',
        response.headers['content-disposition'] ||
          'attachment; filename="Skillfyme-certificate.pdf"'
      );

      res.send(response.data);
    } catch (err) {
      next(err);
    }
  }
);
