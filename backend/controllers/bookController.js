const RecordBook = require('../models/RecordBook');

const getBooks = async (req, res) => {
  try {
    const books = await RecordBook.find({ user: req.user._id });
    res.json(books);
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
};

const createBook = async (req, res) => {
  const { name, description } = req.body;
  try {
    const book = await RecordBook.create({ name, description, user: req.user._id });
    res.status(201).json(book);
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { getBooks, createBook };
