const express = require('express');
const authToken = require('../util/authToken');
const bcrypt = require('bcrypt');
const getUserInfo = require('../util/getUserInfo');
const router = express.Router();
const jwt = require('jsonwebtoken');
const { sendMessageConfirmation } = require('../util/sendEmail');
const generateUniqueId = require('../util/uniqueId');

const User = require('../models/User');
const Support = require('../models/Support');
const BarcodeFood = require('../models/BarcodeFood');

// Check auth initially
router.post('/', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (user.rank !== "admin") {
            return res.json({
                status: 'error',
                message: 'Not admin.',
            });
        }
        const users = await User.find({}, { username: 1, _id: 1, premium: 1, profileImg: 1, usernameDecoration: 1, /* Admin stuff next */ verifyEmailCode: 1, rank: 1, trouble: 1, friends: 1, extraDetails: 1, pastWorkoutsLength: { $size: "$pastWorkouts" } });
        const supportTickets = await Support.find({})
            .sort({ timestamp: -1 })
            .limit(50);
        const barcodes = await BarcodeFood.find({})
            .sort({dateAdded: -1});
        

        return res.json({
            status: 'success',
            user: {...getUserInfo(user)},
            users,
            supportTickets,
            barcodes,
        });

    } catch(err) {
        console.error(err);
    }
});

// Login to admin
router.post('/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        let user;
        if (username.includes("@")) {
            user = await User.findOne({email: username});
        } else {
            user = await User.findOne({username});
        }
        if (!user) {
            return res.json({
                status: 'error',
                message: 'No user with that username/email!',
            });
        }
        const checkPass = await bcrypt.compare(password, user.password);
        if (!checkPass) {
            return res.json({
                status: 'error',
                message: 'Incorrect password!',
            });
        }
        if (user.rank !== 'admin') {
            return res.json({
                status: 'error',
                message: 'Not admin.',
            });
        } 
        
        const token = jwt.sign({ userId: user._id }, process.env.JWT_SECRET);
        res.cookie('auth-token', token, {expires: new Date(Date.now() + 20 * 365 *  24 * 60 * 60 * 1000) });

        const users = await User.find({}, { username: 1, _id: 1, premium: 1, profileImg: 1, usernameDecoration: 1, /* Admin stuff next */ verifyEmailCode: 1, rank: 1, trouble: 1, friends: 1, extraDetails: 1, pastWorkoutsLength: { $size: "$pastWorkouts" } });
        const supportTickets = await Support.find({})
            .sort({ timestamp: -1 })
            .limit(50);
        const barcodes = await BarcodeFood.find({})
            .sort({dateAdded: -1});
        
        return res.json({
            status: 'success',
            user: {...getUserInfo(user)},
            users,
            supportTickets,
            barcodes,
        });
    } catch(err) {
        console.error(err);
    }
});

// All users sent to client and search is local now
// router.post('/searchusers', authToken, async (req, res) => {
//     try {
//         const admin = await User.findById(req.userId);
//         if (admin.rank !== 'admin') {
//             return res.json({
//                 status: 'error',
//                 message: 'Not admin.',
//             });
//         } 
//         const { search, username, } = req.body;
//         const users = await User.find(
//             { username: { $regex: search, $options: 'i' } },
//             { username: 1, _id: 1, premium: 1, profileImg: 1, usernameDecoration: 1, /* Admin stuff next */ verifyEmailCode: 1, rank: 1, trouble: 1 });
        
//         //const filteredUsers = users.filter(user => user.username !== username);
//         res.json({
//             status: 'success',
//             users: users,
//             // [
//             //     { "_id": "690295af9feed1676b9c407f","premium": true, "profileImg": {"public_id": "", "url": "https://png.pngtree.com/png-vector/20231127/ourmid/pngtree-test-red-flat-icon-isolated-product-png-image_10722512.png"}, "username": "DBuser", "usernameDecoration": {"prefix": "test", "prefixColor": "red"}}

//             // ],
//         });
//     } catch(err) {
//         console.error(err);
//     }
// });

router.post("/assignpassword", authToken, async (req, res) => {
    try {   
        const admin = await User.findById(req.userId);
        if (admin.rank !== 'admin') {
            return res.json({
                status: 'error',
                message: 'Not admin.',
            });
        } 
        const {userId, password} = req.body;
        const user = await User.findById(userId);
        const hashedPassword = await bcrypt.hash(password, 10);
        user.password = hashedPassword;
        await user.save();
        return res.json({
            status: "success",
        })

    } catch (err) {
        console.error(err);
    }
});

router.post("/assignpremium", authToken, async (req, res) => { 
    try {   
        const admin = await User.findById(req.userId);
        if (admin.rank !== 'admin') {
            return res.json({
                status: 'error',
                message: 'Not admin.',
            });
        } 
        const {userId, value} = req.body;
        const user = await User.findById(userId);
        // console.log(JSON.stringify(user._id) === JSON.stringify(admin._id));
        // if (JSON.stringify(user._id) === JSON.stringify(admin._id)) return res.json({status: "error", message: "Same user error"})
        user.premium = value;
        await user.save();
        return res.json({
            status: "success",
        })

    } catch (err) {
        console.error(err);
    }
});

router.post("/assignfreeze", authToken, async (req, res) => { 
    try {   
        const admin = await User.findById(req.userId);
        if (admin.rank !== 'admin') {
            return res.json({
                status: 'error',
                message: 'Not admin.',
            });
        } 
        const {userId, value} = req.body;
        const user = await User.findById(userId);
        user.trouble.frozen = value;
        user.markModified("trouble");
        await user.save();
        return res.json({
            status: "success",
        })

    } catch (err) {
        console.error(err);
    }
});

router.post("/assignprefix", authToken, async (req, res) => { 
    try {   
        const admin = await User.findById(req.userId);
        if (admin.rank !== 'admin') {
            return res.json({
                status: 'error',
                message: 'Not admin.',
            });
        } 
        const {userId, value} = req.body;
        const user = await User.findById(userId);
        user.set("usernameDecoration.prefix", value);
        await user.save();
        return res.json({
            status: "success",
        })

    } catch (err) {
        console.error(err);
    }
});

router.post("/assignprefixcolor", authToken, async (req, res) => { 
    try {   
        const admin = await User.findById(req.userId);
        if (admin.rank !== 'admin') {
            return res.json({
                status: 'error',
                message: 'Not admin.',
            });
        } 
        const {userId, value} = req.body;
        const user = await User.findById(userId);
        user.set("usernameDecoration.prefixColor", value);
        await user.save();
        return res.json({
            status: "success",
        })

    } catch (err) {
        console.error(err);
    }
});
router.post("/addaicredit", authToken, async (req, res) => { 
    try {   
        const admin = await User.findById(req.userId);
        if (admin.rank !== 'admin') {
            return res.json({
                status: 'error',
                message: 'Not admin.',
            });
        } 
        const {userId, } = req.body;
        const user = await User.findById(userId);
        user.set("extraDetails.ai.image.credits", user.extraDetails.ai.image.credits + 1);
        await user.save();
        return res.json({
            status: "success",
        })

    } catch (err) {
        console.error(err);
    }
});

router.post("/addaiworkouthelpercredits", authToken, async (req, res) => {
    try {
        const admin = await User.findById(req.userId);
        if (admin.rank !== 'admin') {
            return res.json({
                status: 'error',
                message: 'Not admin.',
            });
        }

        const { userId } = req.body;
        const user = await User.findById(userId);
        if (!user) {
            return res.json({
                status: 'error',
                message: 'User not found.',
            });
        }

        user.extraDetails = user.extraDetails || {};
        user.extraDetails.ai = user.extraDetails.ai || {};
        user.extraDetails.ai.aiWorkoutHelper = user.extraDetails.ai.aiWorkoutHelper || {};

        const currentCredits = Number(user.extraDetails.ai.aiWorkoutHelper.credits);
        user.extraDetails.ai.aiWorkoutHelper.credits = (Number.isFinite(currentCredits) ? currentCredits : 10) + 10;
        user.markModified("extraDetails");
        await user.save();

        return res.json({
            status: "success",
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            status: 'error',
            message: 'Internal error',
        });
    }
});

router.post("/deleteaccount", authToken, async (req, res) => {
    try {
        const admin = await User.findById(req.userId);
        if (admin.rank !== 'admin') {
            return res.json({
                status: 'error',
                message: 'Not admin.',
            });
        } 
        const {userId, } = req.body;
        await User.deleteOne({_id: userId});
        return res.json({
            status: "success",
        })
    } catch(err) {
        console.error(err);
    }
});

router.post("/contactsupport", async (req, res) => {
    try {
        const {type, userId, username, email} = req.body;
        switch (type) {
            case "generalsupport": {
                const {subject, message} = req.body.data;
                const newSupport = new Support({
                    userId,
                    email,
                    type,
                    data: {subject, message},
                });
                await newSupport.save();
                // Send email to person letting them know we received their ticket
                if (email) {
                    sendMessageConfirmation(email, username ?? "User");
                }
                
                break;
            }
            case "reportabug": {
                const {subject, message} = req.body.data;
                const newSupport = new Support({
                    userId,
                    email,
                    type,
                    data: {subject, message},
                });
                await newSupport.save();
                // Send email to person letting them know we received their ticket
                if (email) {
                    sendMessageConfirmation(email, username ?? "User");
                }
                break;
            }
            case "requestfeature": {
                const {subject, message} = req.body.data;
                const newSupport = new Support({
                    userId,
                    email,
                    type,
                    data: {subject, message},
                });
                await newSupport.save();
                // Send email to person letting them know we received their ticket
                if (email) {
                    sendMessageConfirmation(email, username ?? "User");
                }
                break;
            }
        }

        return res.json({status: "success"});
    } catch(err) {
        console.error(err);
    }
});

router.post("/dismissticket", authToken, async (req, res) => {
    try {
        const admin = await User.findById(req.userId);
        if (admin.rank !== 'admin') {
            return res.json({
                status: 'error',
                message: 'Not admin.',
            });
        } 
        const {ticketId, value } = req.body;
        const ticket = await Support.findById(ticketId);
        ticket.dismissed = value;
        await ticket.save();
        return res.json({
            status: "success",
        })
    } catch(err) {
        console.error(err);
    }
});

const flattenObject = (obj, prefix = '') => {
  return Object.keys(obj).reduce((acc, k) => {
    const pre = prefix.length ? prefix + '.' : '';
    if (typeof obj[k] === 'object' && obj[k] !== null && !Array.isArray(obj[k])) {
      Object.assign(acc, flattenObject(obj[k], pre + k));
    } else {
      acc[pre + k] = obj[k];
    }
    return acc;
  }, {});
};

router.post("/submitconfiguration", authToken, async (req, res) => {
    try {
        const admin = await User.findById(req.userId);
        if (admin.rank !== 'admin') {
            return res.status(403).json({ status: 'error', message: 'Not admin.' });
        }

        const { configuration, username } = req.body; 

        if (!configuration || typeof configuration !== "object") {
            return res.status(400).json({ status: 'error', message: 'Invalid JSON.' });
        }

        // 1. Convert { extraDetails: { preferences: { theme: 'dark' } } }
        //    Into { "extraDetails.preferences.theme": "dark" }
        const updateData = flattenObject(configuration);

        // 2. Perform a single bulk update
        // {} matches all users. $set with dot notation preserves other fields.
        console.log("Update data:", updateData);

        if (username) {
            const user = await User.findOne({ username: username.trim() }).select('_id');
            if (!user) {
                return res.json({ status: 'error', message: 'User not found.' });
            }
            await User.updateOne({ _id: user._id }, { $set: updateData });
        } else {
            await User.updateMany({}, { $set: updateData });
        }
        

        return res.json({ status: "success" });
    } catch (err) {
        console.error(err);
        res.status(500).json({ status: 'error', message: 'Internal error' });
    }
});

// View user data route for debugging purposes.
router.get("/viewuserdata", authToken, async (req, res) => {
    try {
        const admin = await User.findById(req.userId);
        if (admin.rank !== 'admin') {
            return res.status(403).json({ status: 'error', message: 'Not admin.' });
        }
        const { userId } = req.query;
        const user = await User.findById(userId, {username: 1, email: 1, name: 1, rank: 1, verifyEmailCode: 1, rank: 1, premium: 1, friendRequests: 1, friendsAdded: 1, friends: 1, trouble: 1, googleId: 1, appleId: 1, lastOnline: 1, dateJoined: 1, schedule: 1 , settings: 1, usernameDecoration: 1, extraDetails: 1, premiumSubscription: 1, forgotPassword: 1, authCount: 1, pushToken: 1, pushTokens: 1, }) // Only return selected fields

        if (!user) {
            return res.status(404).json({ status: 'error', message: 'User not found.' });
        }

        //res.json({ status: 'success', data: user });
        const formattedData = JSON.stringify({ status: 'success', data: user }, null, 2);
        res.header("Content-Type", 'application/json');
        res.send(formattedData);
    } catch (err) {
        console.error(err);
        res.status(500).json({ status: 'error', message: 'Internal error' });
    }
});

// assignwarn
router.post("/assignwarn", authToken, async (req, res) => {
  try {
      const admin = await User.findById(req.userId);
        if (admin.rank !== 'admin') {
            return res.status(403).json({ status: 'error', message: 'Not admin.' });
        }
      const {userId, warn} = req.body;
      const user = await User.findById(userId);
      const trouble = user.trouble || { warnings: [], bans: [], frozen: false };
      if (!trouble.warnings) trouble.warnings = [];
      trouble.warnings.push({...warn, id: generateUniqueId()});
      user.trouble = trouble;
      user.markModified("trouble");
    await user.save();
    return res.json({
        status: "success",
    });
    } catch (err) {
        console.error(err);
        res.status(500).json({ status: 'error', message: 'Internal error' });
    }
});

// remove barcode
router.post("/removebarcode", authToken, async (req, res) => {
    try {
        const admin = await User.findById(req.userId);
        if (admin.rank !== 'admin') {
            return res.status(403).json({ status: 'error', message: 'Not admin.' });
        }
        const {barcodeId} = req.body;
        await BarcodeFood.deleteOne
        ({_id: barcodeId});
        return res.json({
            status: "success",
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ status: 'error', message: 'Internal error' });
    }
});

module.exports = router;