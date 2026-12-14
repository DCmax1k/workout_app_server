const express = require('express');
const authToken = require('../util/authToken');
const bcrypt = require('bcrypt');
const router = express.Router();
const cloudinary = require("../util/cloudinary");

const User = require('../models/User');
const Activity = require('../models/Activity');
const BarcodeFood = require('../models/BarcodeFood');

const deepMerge = require('../util/deepMerge');
const getUserInfo = require('../util/getUserInfo');
const findInsertIndex = require('../util/findInsertIndex');
const getDateKey = require('../util/getDateKey');
const confirmActivityPreferences = require('../util/confirmActivityPrefs');
const { requestSendPushNotification } = require('../util/sendNotification');
const fetchFoodDataFromAPI = require('../util/fetchFoodDataFromAPI');
const generateUniqueId = require('../util/uniqueId');
const { systemThemes, freeSystemThemes } = require('../util/systemThemes');

function validateUsername(username) {
    if (username === 'YOU') return "Username cannot be 'YOU'";
    if (username === 'User1') return "Username cannot be 'User1'";
    if (username.includes(',')) return 'Username cannot contain ","';
    if (username.includes(' ')) return 'Username cannot contain " "';
    if (username.length > 15) return 'Username cannot be longer than 15 characters';
    if (username.length < 2) return 'Username must include at least 2 character';
    return 'success';
}

async function addActivityPeopleDetails(activities) {
    const allPeopleDetails = {};
    return Promise.all(activities.map(async activity => {
        const act = activity.toObject();
        const peopleDetails = {};

        await Promise.all(act.people.map(async personId => {
            if (peopleDetails[personId]) return;
            if (allPeopleDetails[personId]) {
                peopleDetails[personId] = allPeopleDetails[personId];
                return;
            }

            const person = await User.findById(personId);
            if (!person) return;

            const personInfo = {...getUserInfo(person), userId: personId};
            peopleDetails[personId] = personInfo;
            allPeopleDetails[personId] = personInfo;
        }));

        return {...act, peopleDetails};
    }));
}


// Upload user data. Each key and value pair are set in db, not synced
router.post('/uploaddata', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {dataToUpload} = req.body;
        const keys = Object.keys(dataToUpload);

        keys.forEach(key => {
            // Checks for protection
            if (['_id', 'dbId', 'username', 'usernameDecoration', 'name', 'email', 'dateJoined', 'rank', 'premium', 'friends', 'subscriptions', 'profileImg', 'trouble', 'googleId', 'appleId', 'facebookId'].includes(key)) {
                return;
            }
            user[key] = dataToUpload[key];
        });

        await user.save();
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});


// Full download of user
router.post('/downloaddata', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {keys} = req.body;

        const dataToDownload = {};
        keys.forEach(key => {
            dataToDownload[key] = user[key];
        });

        res.json({status: "success", dataToDownload});

    } catch(err) {
        console.error(err);
    }
});

// Update user, sends updates about the user to sync to the db - Not using yet
router.post('/updateuser', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        const {updates} = req.body;
        if (!user || !updates) return res.json({status: "error", message: "User not found"});
        
        const newUser = deepMerge(JSON.parse(JSON.stringify(user)), updates);
        user = newUser;
        //await user.save();
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/editprofile', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {key, value} = req.body;
        switch (key) {
            case "username":
                
                const vUsername = validateUsername(value);
                if (vUsername !== 'success') return res.json({status: 'error', message: vUsername});
                const checkUser = await User.findOne({ username: value });
                if (checkUser) {
                    return res.json({status: 'error', message: 'Username already taken'});
                }
                user.username = value;
                await user.save();
                break;
            case "desc":
                user.usernameDecoration.description = value;
                user.markModified("usernameDecoration");
                await user.save();
                break;
            case "profileImg":
                const image = value;
                const result = await cloudinary.uploader.upload(image, {
                    folder: "profileImages",
                });
                const imageURL = result.secure_url;
                const imageID = result.public_id;

                // Delete old image here
                const oldImageID = user.profileImg.public_id;
                if (oldImageID) {
                    await cloudinary.uploader.destroy(oldImageID);
                }

                // Save new url
                user.profileImg.url = imageURL;
                user.profileImg.public_id = imageID;
                user.markModified("profileImg");
                await user.save();
                return res.json({
                    status: 'success',
                    imageURL,
                    imageID,
                });
            case "email":
                const checkThirdParty = user.googleId || user.appleId || user.facebookId;
                if (checkThirdParty) {
                    return res.json({status: 'error', message: 'Cannot change email for third party accounts'});
                }
                const checkEmail = await User.findOne({ email: value });
                if (checkEmail) {
                    return res.json({status: 'error', message: 'Email already taken'});
                }
                user.email = value;
                await user.save();
                return res.json({status: "success"});
            case "password":
                const checkPass = await bcrypt.compare(value, user.password);
                if (!checkPass) {
                    return res.json({
                        status: 'error',
                        message: 'Incorrect password!',
                    });
                }
                const {newPassword} = req.body;
                const hashedPassword = await bcrypt.hash(newPassword, 10);
                user.password = hashedPassword;
                await user.save();
                return res.json({status: "success"});
            default:
                return res.json({status: 'error', message: "Key doesn't match"});
        }
        return res.json({status: "success",});
    } catch(err) {
        console.error(err);
    }
})

router.post('/setnickname', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        if (!user.premium) return res.json({status: "error", message: "Premium is required to set friend nicknames"});

        const {friendId, nickname} = req.body;
        if (typeof friendId !== "string" || !friendId.trim() || typeof nickname !== "string") {
            return res.json({status: "error", message: "A friend and nickname are required"});
        }
        const normalizedNickname = nickname.trim();
        if (Array.from(normalizedNickname).length > 16) {
            return res.json({status: "error", message: "Nicknames cannot be longer than 16 characters"});
        }

        const normalizedFriendId = friendId.trim();
        if (!user.friends.some(id => String(id) === normalizedFriendId)) {
            return res.json({status: "error", message: "User is not your friend"});
        }

        user.extraDetails = user.extraDetails || {};
        user.extraDetails.friendsNicknames = user.extraDetails.friendsNicknames || {};
        user.extraDetails.friendsNicknames[normalizedFriendId] = {nickname: normalizedNickname};
        user.markModified("extraDetails");
        await user.save();

        return res.json({status: "success"});
    } catch (err) {
        console.error(err);
        return res.status(500).json({status: "error", message: "Failed to save nickname"});
    }
});


router.post('/infiniteactivityscroll', authToken, async (req, res) => {
    try {
        const {cursor} = req.body;
        const requestedLimit = Number(req.body.limit ?? 10);
        if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 50) {
            return res.status(400).json({status: "error", message: "Invalid activity page size"});
        }

        const query = {people: req.userId};
        if (cursor) {
            const cursorTimestamp = new Date(cursor.timestamp);
            const validId = typeof cursor.id === 'string' && /^[a-f\d]{24}$/i.test(cursor.id);
            if (Number.isNaN(cursorTimestamp.getTime()) || !validId) {
                return res.status(400).json({status: "error", message: "Invalid activity cursor"});
            }

            query.$or = [
                {timestamp: {$lt: cursorTimestamp}},
                {timestamp: cursorTimestamp, _id: {$lt: cursor.id}},
            ];
        }

        const page = await Activity.find(query)
            .sort({timestamp: -1, _id: -1})
            .limit(requestedLimit + 1);
        const hasMore = page.length > requestedLimit;
        const activities = await addActivityPeopleDetails(page.slice(0, requestedLimit));
        const lastActivity = activities[activities.length - 1];

        return res.json({
            status: "success",
            activities,
            hasMore,
            nextCursor: lastActivity ? {timestamp: lastActivity.timestamp, id: lastActivity._id} : null,
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({status: "error", message: "Unable to load activity"});
    }
});


router.post('/requestactivity', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "No user"});
        const {activityData} = req.body;
        
        const userFriends = user.friends;
        const people = [...userFriends, req.userId];

        // Check activity preferences
        const checkPrefs = confirmActivityPreferences(user.extraDetails.preferences, activityData.type);
        if (!checkPrefs) return res.json({status: "success", reject: true});
        let showAchievement = activityData.type === "complete_workout_achievement";
        // if an achievement one, check if already posted
        // Check if already notified users of this activity - need only for certain details objects
        if (showAchievement) {
            // Check if prefs say acheivement and no workout
            if (!user.extraDetails.preferences.workouts) {
                console.log("setting to null");
                activityData.details.workout = null;
            }
            // grab the server total workouts
            //if (user.streak.achievementAmount < activityData.details.totalWorkouts) {
            if (user.streak.achievementAmount < user.pastWorkouts.length) {
                console.log("Setting streak amount");
                //user.streak.achievementAmount = activityData.details.totalWorkouts
                user.streak.achievementAmount = user.pastWorkouts.length
                await user.save();
            }

            const allActivityByUser = await Activity.find({userId: req.userId, type: "complete_workout_achievement"});
            //if (allActivityByUser.map(a => a.details.totalWorkouts).includes(activityData.details.totalWorkouts)) {
            if (allActivityByUser.map(a => a.details.totalWorkouts).includes(user.pastWorkouts.length)) {
                showAchievement = false;
                activityData.type = "complete_workout";
            }
        }
        

        const newActivity = new Activity({
            userId: user._id,
            type: activityData.type,
            timestamp: Date.now(),
            people,
            details: activityData.details,
            reactions: {},
        });
        await newActivity.save();

        const allPeopleDetails = {};
        const act = newActivity.toObject();
        const peopleDetails = {};
        await Promise.all(act.people.map(async pId => {
            if (peopleDetails[pId]) return;
            if (allPeopleDetails[pId]) return peopleDetails[pId] = allPeopleDetails[pId];
            const p = await User.findById(pId);
            const pInfo = {
                userId: pId,
                username: p.username,
                usernameDecoration: p.usernameDecoration,
                premium: p.premium,
                profileImg: p.profileImg,
            }; 
            peopleDetails[pId] = pInfo;
            allPeopleDetails[pId] = pInfo;
        }));

        // Send notifications to people in activity except user
        userFriends.forEach(async fId => {
            if (fId === req.userId) return;
            const friend = await User.findById(fId);
            if (!friend) return;
            const sendNoti = friend.extraDetails?.preferences?.friendsActivityPush ?? true;
            if (sendNoti) {
                const pushTokens = friend.pushTokens;
                if (pushTokens.length === 0) return;
                const title = friend.extraDetails?.friendsNicknames[user._id].nickname || `${user.username}`;
                const messageBody = showAchievement ? `Just achieved a new milestone!` : activityData.type === "complete_workout" ? `Just completed a workout!` : `Just shared an activity!`;
                requestSendPushNotification(pushTokens, title, messageBody, {type: "activity", activityId: newActivity._id});

            }
        });


        return res.json({status: "success", activity: {...act, peopleDetails},});

    } catch(err) {
        console.error(err);
    }
});



router.post('/logpastworkout', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {data} = req.body;

        const pastWorkouts = user.pastWorkouts;
        pastWorkouts.unshift(data);
        user.pastWorkouts = pastWorkouts;
        user.markModified("pastWorkouts");

        const completedExercises = user.completedExercises;
        data.exercises.forEach(ex => {
            if (completedExercises[ex.id]) {
                completedExercises[ex.id].push(ex);
            } else {
                completedExercises[ex.id] = [ex];
            }
        })
        user.completedExercises = completedExercises;
        user.markModified("completedExercises");
        
        await user.save();
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post("/deletepastworkout", authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {data} = req.body;
        const pastWorkouts = user.pastWorkouts;
        // Go through each exercise and delete the completed exercise info with the same data as workout
        const completedExercises = user.completedExercises || {};
        data.exercises.forEach(exer => {
            const exTime = exer.date;
            let completedIndex = completedExercises[exer.id]?.findIndex(ex => ex.date === exTime); 
            if (completedIndex === -1 || completedIndex === undefined) return;
            do {
               completedExercises[exer.id].splice(completedIndex, 1);
               completedIndex = completedExercises[exer.id].findIndex(ex => ex.date === exTime); 
            } while (completedIndex > -1)
        });
        // Find workout
        const ind = pastWorkouts.findIndex(w => w.time === data.time);

        // Subtract expenditure data from that day
        const expenditureData = JSON.parse(JSON.stringify(user.tracking.insights["expenditure"].data));
        let idx = expenditureData.length - 1;
        let isSameDay = false; 
        while (!isSameDay) {
            isSameDay = new Date(expenditureData[idx]?.date).toDateString() === new Date(pastWorkouts[ind].time).toDateString();
            if (isSameDay) {
                const totalExpenditure = pastWorkouts[ind].totalExpenditure || 0;
                expenditureData[idx].amount = Math.max(0, expenditureData[idx].amount - totalExpenditure);
                break;
            }
            idx--;
            if (idx < 0) break;
        }
        
        // Slice out to delete
        pastWorkouts.splice(ind, 1);

        user.pastWorkouts = pastWorkouts;
        user.tracking.insights["expenditure"].data = expenditureData;
        user.completedExercises = completedExercises;
        user.markModified("pastWorkouts");
        user.markModified("tracking");
        user.markModified("completedExercises");
        await user.save();
        res.json({status: "success"});

    } catch(err) {
        console.error(err);
    }
})

// Add reaction to 
router.post('/activityreact', authToken, async (req, res) => {
    try {
        
        const {activityId, emoji} = req.body; // Send "" for emoji to unreact
        const activity = await Activity.findById(activityId);
        // clear user from all emojis, then add the requested one
        const reactions = activity.reactions;
        Object.keys(reactions).forEach(e => {
            if (reactions[e].includes(req.userId)) {
                reactions[e] = reactions[e].filter(id => id !== req.userId)
            }
        });
        if (emoji) {
            if (reactions[emoji]) {
                reactions[emoji] = [...reactions[emoji], req.userId];
            } else {
                reactions[emoji] = [req.userId];
            }
        }
        activity.reactions = reactions;
        activity.markModified("reactions");
        await activity.save();

        // Send push noti to owner of activity about reation
        const ownerID = activity.userId;
        if (ownerID !== req.userId) {
            if (activity.reationNotificationsSent?.includes(req.userId)) {
                console.log("Already sent reaction notification for this user");
                return res.json({status: "success", activity: {...activity.toJSON()}});
            }
            const owner = await User.findById(ownerID);
            const user = await User.findById(req.userId);
            const sendNoti = owner.extraDetails?.preferences?.activityReactionPush ?? true;
            if (sendNoti) {
                activity.reationNotificationsSent = [...activity.reationNotificationsSent, req.userId];
                await activity.save();
                const pushTokens = owner.pushTokens;
                const name = owner.extraDetails?.friendsNicknames[user._id]?.nickname || user.username;
                requestSendPushNotification(pushTokens, "New Activity Reaction", `${name} just reacted to your activity!`, {type: "activity_reaction", activityId: activity._id});
            }
        }


        return res.json({status: "success", activity: {...activity.toJSON()}});

    } catch(err) {
        console.error(err);
    }
});

// Search users
router.post('/searchusers', authToken, async (req, res) => {
    try {
        const { search, username, } = req.body;
        const users = await User.find({ username: { $regex: search, $options: 'i' } }, { username: 1, _id: 1, premium: 1, profileImg: 1, usernameDecoration: 1, });
        
        const filteredUsers = users.filter(user => user.username !== username);
        res.json({
            status: 'success',
            users: filteredUsers,
            // [
            //     { "_id": "690295af9feed1676b9c407f","premium": true, "profileImg": {"public_id": "", "url": "https://png.pngtree.com/png-vector/20231127/ourmid/pngtree-test-red-flat-icon-isolated-product-png-image_10722512.png"}, "username": "DBuser", "usernameDecoration": {"prefix": "test", "prefixColor": "red"}}

            // ],
        });
    } catch(err) {
        console.error(err);
    }
});

const addUser = async (user, friend) => {
    // Add person to added of user
    const friendsAdded = user.friendsAdded;
    const newFriendsAdded = [...friendsAdded, getUserInfo(friend)];
    user.friendsAdded = newFriendsAdded;
    user.markModified("friendsAdded");
    await user.save();

    // Add user to friendRequests of person
    const personFriendRequests = friend.friendRequests;
    const newPersonFriendRequests = [{...getUserInfo(user), read: false}, ...personFriendRequests]
    friend.friendRequests = newPersonFriendRequests;
    friend.markModified("friendRequests");
    await friend.save();
    // Send push noti to friend about request
    if (friend.extraDetails?.preferences?.friendRequestsPush ?? true) {
        requestSendPushNotification(friend.pushTokens, "New Friend Request", `${user.username} just sent you a friend request!`, {type: "friend_request", userId: user._id});
    }
}
const acceptUser = async (user, friend) => {
    // Remove friend from user friendrequests & Add friend to user friends
    const friendRequests = user.friendRequests;
    const newFriendRequests = friendRequests.filter(p => p._id != JSON.parse(JSON.stringify(friend._id)));
    user.friendRequests = newFriendRequests;
    user.friends = [...user.friends, getUserInfo(friend)._id];
    user.markModified("friendRequests");
    user.markModified("friends");
    await user.save();

    // Remove user from friend friendsAdded & Add user to friends friends
    const personFriendsAdded = friend.friendsAdded;
    const newPersonFriendsAdded = personFriendsAdded.filter(p => p._id != JSON.parse(JSON.stringify(user._id)))
    friend.friendsAdded = newPersonFriendsAdded;
    friend.friends = [...friend.friends, getUserInfo(user)._id];
    friend.markModified("friendsAdded");
    friend.markModified("friends");
    await friend.save();

    // Send push noti to friend about acceptance
    if (friend.extraDetails?.preferences?.friendRequestsPush ?? true) {
        requestSendPushNotification(friend.pushTokens, "Friend Request Accepted", `${user.username} just accepted your friend request!`, {type: "friend_accept", userId: user._id});
    }
}

// HANDLES (Add user / send friend request) & (Accept user friend request)
router.post('/adduser', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        const {person} = req.body;
        const friend = await User.findById(person._id);
        if (!user || !person) return res.json({status: "error", message: "User not found"});

        if (friend.friendsAdded.map(p => p._id).includes(req.userId)) {
            // Friend already added user, so user will accept instead of add
            await acceptUser(user, friend);
        } else {
            // Add user
            await addUser(user, friend);
        }
        
        
        res.json({status: "success", freshUserInfo: getUserInfo(user, true) });

    } catch(err) {
        console.error(err);
    }
});

const removeUser = async (user, friend) => {
    // Remove user from friends friends
    const newUserFriends = user.friends.filter(f => f !== JSON.parse(JSON.stringify(friend._id)));
    user.friends = newUserFriends;
    user.markModified("friends");
    await user.save();

    // Remove friend from user friends
    const newFriendFriends = friend.friends.filter(u => u !== JSON.parse(JSON.stringify(user._id)));
    friend.friends = newFriendFriends;
    friend.markModified("friends");
    await friend.save();

}
const unaddUser = async (user, friend) => {
    // Remove friend from user friendsAdded
    const newUserFriendsAdded = user.friendsAdded.filter(fa => fa._id !== JSON.parse(JSON.stringify(friend._id)));
    user.friendsAdded = newUserFriendsAdded;
    user.markModified("friendsAdded");
    await user.save();

    // Remove user from friends friendRequests
    const newFriendFriendRequests = friend.friendRequests.filter(fr => fr._id !== JSON.parse(JSON.stringify(user._id)));
    friend.friendRequests = newFriendFriendRequests;
    friend.markModified("friendRequests");
    await friend.save();

}

// HANDLES (Unadd user / unsend friend request) & (Remove friend)
router.post('/unadduser', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        const {person} = req.body;
        const friend = await User.findById(person._id);
        if (!user || !person) return res.json({status: "error", message: "User not found"});

        if (friend.friends.includes(req.userId)) {
            // Friend already accepted user, so user will remove instead of unadd
            await removeUser(user, friend);
        } else {
            // Unadd user
            await unaddUser(user, friend);
        }
        
        
        res.json({status: "success", freshUserInfo: getUserInfo(user) });

    } catch(err) {
        console.error(err);
    }
});
// HANDLES reject request - opposite of unadding
router.post('/rejectuser', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        const {person} = req.body;
        const friend = await User.findById(person._id);
        if (!user || !person) return res.json({status: "error", message: "User not found"});

        await unaddUser(friend, user);
        
        
        res.json({status: "success", freshUserInfo: getUserInfo(user) });

    } catch(err) {
        console.error(err);
    }
});

router.post('/readallnotis', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});

        const newFriendRequests = user.friendRequests.map(fr => {
            return {...fr, read: true}
        });
        user.friendRequests = newFriendRequests;
        user.markModified("friendRequests");
        await user.save();
        
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/saveworkout', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {workout} = req.body;
        
        const savedWorkouts = user.savedWorkouts;
        const idx = savedWorkouts.findIndex(w => w.id === workout.id);
        if (idx >= 0) {
            // Update existing
            savedWorkouts[idx] = workout;
        } else {
            // New save
            savedWorkouts.unshift(workout);
        }
        user.savedWorkouts = savedWorkouts;
        user.markModified("savedWorkouts");
        await user.save();
        
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/updateworkouts', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {workouts} = req.body;
        if (!workouts || !Array.isArray(workouts)) return res.json({status: "error", message: "Invalid workouts data"});

        const savedWorkouts = user.savedWorkouts;
        workouts.forEach(workout => {
            const idx = savedWorkouts.findIndex(w => w.id === workout.id);
            if (idx >= 0) {
                savedWorkouts[idx] = workout;
            }
        });
        user.savedWorkouts = savedWorkouts;
        user.markModified("savedWorkouts");
        await user.save();
        
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/removeworkout', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {workoutID} = req.body;

        const savedWorkouts = user.savedWorkouts;
        const newSavedWorkouts = savedWorkouts.filter(w => w.id !== workoutID);
        user.savedWorkouts = newSavedWorkouts;

        // Remove from old schedule if exists
        let schedule = user.schedule;
        const newRotation = user.schedule?.rotation?.filter(id => id !== workoutID);
        schedule = {...schedule, rotation: newRotation || [], currentIndex: 0}
        user.schedule = schedule;

        user.markModified("savedWorkouts");
        user.markModified("schedule");
        await user.save();
        
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});


router.post('/updatesettings', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {key, value} = req.body;

        user.settings[key] = value;
        user.markModified("settings");
        await user.save();
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/updatevisiblewidgets', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});

        const {visibleWidgets} = req.body;
        if (!Array.isArray(visibleWidgets) || visibleWidgets.some(widget => typeof widget !== 'string' || widget.length > 100)) {
            return res.json({status: "error", message: "Invalid visible widgets"});
        }

        user.tracking.visibleWidgets = visibleWidgets;
        user.markModified("tracking");
        await user.save();

        res.json({status: "success"});
    } catch(err) {
        console.error(err);
        res.status(500).json({status: "error", message: "Failed to update visible widgets"});
    }
});

router.post('/pushloggingweightlayout', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {category, obj} = req.body;
        
        const c = user.tracking.logging[category];
        if (!c) user.tracking.logging[category] = {};
        const cData = user.tracking.logging[category].data ?? [];
        if (cData.length === 0 || new Date(cData[cData.length -1].date).getTime() < new Date(obj.date).getTime()) {
            cData.push(obj);
        } else {
            const idx = findInsertIndex(cData.map(d => d.date), obj.date);
            cData.splice(idx, 0, obj);
        }
        
        user.tracking.logging[category].data = cData;
        user.markModified("tracking");
        await user.save();
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/deletedatapoint', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {category, timeOfData} = req.body;
        
        const dataa = user.tracking.logging[category].data;
        const ind = dataa.findIndex(d => d.date === timeOfData);
        const newData = JSON.parse(JSON.stringify(dataa));
        newData.splice(ind, 1);
        
        user.tracking.logging[category].data = newData;
        user.markModified("tracking");
        await user.save();
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/savelogginggoal', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {category, value} = req.body;
        
        user.tracking.logging[category].extraData.goal = value;
        user.markModified("tracking");
        await user.save();
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/addloggingwaterlayout', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {category, valueToAdd} = req.body;
        

        const widget = user.tracking.logging[category];
        const cData = widget.data;
        const currentTime = new Date();
        const newTime = currentTime.getTime();

        const dataEntriesOnDate = widget.data.filter(k => new Date(k.date).toDateString() === currentTime.toDateString());
        if (dataEntriesOnDate.length > 0) {
            // Edit existing entry
            const entryToEdit = dataEntriesOnDate[0];
            const entryIndex = cData.findIndex(e => e.date === entryToEdit.date);
            const obj = {date: newTime, amount: valueToAdd+entryToEdit.amount};
            
            cData[entryIndex] = obj;
            user.tracking.logging[category].data = cData;
        } else {
            // Add new entry
            if (cData.length === 0 || new Date(cData[cData.length -1].date).getTime() < new Date(newTime).getTime()) {
                const obj = {date: newTime, amount: valueToAdd};
                cData.push(obj);

            } else {
                const idx = findInsertIndex(cData.map(d => d.date), newTime);
                const obj = {date: newTime, amount: valueToAdd};
                cData.splice(idx, 0, obj);

            }
            user.tracking.logging[category].data = cData;
        }


        user.markModified("tracking");
        await user.save();
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/savemacrogoal', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {key, value} = req.body;
        
        user.tracking.nutrition[key].extraData.goal = value;
        user.markModified("tracking");
        await user.save();
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/savemeal', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {meal} = req.body;

        const savedMeals = user.savedMeals;
        const idx = savedMeals.findIndex(m => m.id === meal.id);
        if (idx >= 0) {
            // Update existing
            savedMeals[idx] = meal;
        } else {
            // New save
            savedMeals.unshift(meal);
        }
        user.savedMeals = savedMeals;
        user.markModified("savedMeals");
        await user.save();
        
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/savemealconsumption', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {meal, dateKey} = req.body;

        const consumedMeals = user.consumedMeals;
        const dayMeals = consumedMeals[dateKey] || [];
        const idx = dayMeals.findIndex(m => m.id === meal.id);
        if (idx < 0) return res.json({status: "error", message: "Meal not found in consumption for that day"});
        dayMeals[idx] = meal;
        const newConsumedMeals = {...consumedMeals, [dateKey]: dayMeals};
        user.consumedMeals = newConsumedMeals;

        user.markModified("consumedMeals");
        await user.save();
        
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/removemeal', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {meal} = req.body;

        const savedMeals = user.savedMeals;
        const newSavedMeals = savedMeals.filter(m => m.id !== meal.id);
        user.savedMeals = newSavedMeals;

        user.markModified("savedMeals");
        await user.save();
        
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/logconsumption', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {meal, dateKey: requestedDateKey} = req.body;
        const dateKey = requestedDateKey ?? getDateKey(meal.date);
        const dateKeyMatch = typeof dateKey === "string"
            ? /^(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])\/(\d{4})$/.exec(dateKey)
            : null;
        if (!dateKeyMatch) return res.json({status: "error", message: "Invalid consumption date"});
        const [, month, day, year] = dateKeyMatch;
        const parsedDate = new Date(Number(year), Number(month) - 1, Number(day));
        if (parsedDate.getFullYear() !== Number(year) || parsedDate.getMonth() !== Number(month) - 1 || parsedDate.getDate() !== Number(day)) {
            return res.json({status: "error", message: "Invalid consumption date"});
        }
        const consumedMeals = user.consumedMeals;
        const todaysMeals = consumedMeals[dateKey] ?? [];
        const newMeals = [meal, ...todaysMeals];
        const newConsumedMeals = {...consumedMeals, [dateKey]: newMeals};
        user.consumedMeals = newConsumedMeals;
        user.markModified("consumedMeals");
        await user.save();

        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/addmealtoconsumptionday', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {meal, date, id} = req.body;
        const dateKey = getDateKey(date);
        const consumedMeals = user.consumedMeals;
        const todaysMeals = consumedMeals[dateKey] ?? [];
        const newMeals = [{...meal, id, date: date}, ...todaysMeals];
        const newConsumedMeals = {...consumedMeals, [dateKey]: newMeals};
        user.consumedMeals = newConsumedMeals;
        user.markModified("consumedMeals");
        await user.save();

        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});


router.post('/removeconsumption', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {meal} = req.body;
        const dateKey = getDateKey(meal.date);
        const consumedMeals = user.consumedMeals;
        const todaysMeals = consumedMeals[dateKey] ?? [];
        const newMeals = todaysMeals.filter(m => m.id !== meal.id);
        const newConsumedMeals = {...consumedMeals, [dateKey]: newMeals};
        user.consumedMeals = newConsumedMeals;
        user.markModified("consumedMeals");
        await user.save();

        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/savefood', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {food} = req.body;

        const customFoods = user.customFoods;
        customFoods[food.id] = food;
        user.customFoods = customFoods;
        
        user.markModified("customFoods");
        await user.save();
        
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/saveexercise', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {exercise} = req.body;

        const createdExercises = user.createdExercises;
        createdExercises.unshift(exercise);
        user.createdExercises = createdExercises;
        user.markModified("createdExercises");
        await user.save();
        
        
        res.json({status: "success", });

    } catch(err) {
        console.error(err);
    }
});

router.post('/updatesystemtheme', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {systemTheme} = req.body;
        if (!systemThemes.has(systemTheme)) {
            return res.status(400).json({status: "error", message: "Invalid system theme"});
        }
        if (!user.premium && !freeSystemThemes.has(systemTheme)) {
            return res.status(403).json({status: "error", message: "Premium is required for this theme"});
        }

        user.extraDetails = user.extraDetails || {};
        user.extraDetails.preferences = user.extraDetails.preferences || {};
        user.extraDetails.preferences.systemTheme = systemTheme;
        user.markModified("extraDetails");
        await user.save();
        return res.json({status: "success", systemTheme});
    } catch(err) {
        console.error(err);
        return res.status(500).json({status: "error", message: "Failed to update system theme"});
    }
});

router.post('/setpreference', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {key, value} = req.body;
        if (key === "systemTheme") {
            return res.status(400).json({status: "error", message: "Use the system theme route"});
        }
        user.extraDetails.preferences[key] = value;
        user.markModified("extraDetails");
        await user.save();
        res.json({status: "success",});
    } catch(err) {
        console.error(err);
    }
});

router.post('/deleteaccount', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        await User.deleteOne({_id: req.userId});
        res.json({status: "success", message: "Account deleted"});
    } catch(err) {
        console.error(err);
        res.json({status: "error", message: "Failed to delete account"});
    }
});

router.post('/dismisswarning', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {warningId} = req.body;
        const warnings = user.trouble?.warnings || [];
        const newWarnings = warnings.map(w => {
            if (w.id === warningId) {
                return {...w, active: false};
            }
            return w;
        });
        if (!user.trouble) user.trouble = {};
        user.trouble.warnings = newWarnings;
        user.markModified("trouble");
        await user.save();
        res.json({status: "success",});
    } catch(err) {
        console.error(err);
        res.json({status: "error", message: "Failed to dismiss warning"});
    }
});

// update the updates feed counter to value sent by client
router.post('/updatefeedcount', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.json({status: "error", message: "User not found"});
        const {counter} = req.body;
        console.log(counter);
        user.extraDetails.updateFeedSeen = counter;
        user.markModified("extraDetails");
        await user.save();
        res.json({status: "success",});
    } catch(err) {
        console.error(err);
        res.json({status: "error", message: "Failed to update feed counter"});
    }
});

// barcode route with cooldown - checks DB first, if not found checks cooldown, if cooldown passed hits API, then saves to DB
const apiCooldowns = new Map();
router.post('/fetchbarcode', authToken, async (req, res) => {
    try {
        const { barcode } = req.body;
        const userId = req.userId;

        // 1. ALWAYS check the DB first (Unlimited usage)
        let food = await BarcodeFood.findOne({ barcode });

        if (food) {
            console.log("returning ", food.data);
            return res.json({ status: "success", food: {id: generateUniqueId(), ...food.data} });
        }

        // 2. ITEM NOT IN DB - Check Cooldown before hitting external API
        const COOLDOWN_TIME = 60 * 1000; // 60 seconds
        const lastApiCall = apiCooldowns.get(userId);
        const now = Date.now();

        if (lastApiCall && (now - lastApiCall) < COOLDOWN_TIME) {
            const waitTime = Math.ceil((COOLDOWN_TIME - (now - lastApiCall)) / 1000);
            return res.json({ 
                status: "error", 
                message: `To keep this free, please wait ${waitTime}s to fetch new item.` 
            });
        }

        // 3. Update the cooldown timestamp IMMEDIATELY before the fetch
        apiCooldowns.set(userId, now);

        // 4. Hit the external API
        const apiFoodData = await fetchFoodDataFromAPI(barcode);
        
        // Checks for product or missing nutrition information
        if (apiFoodData.status_verbose === "product not found") {
            return res.json({ status: "success", message: "Product not found", status_code: "not_found" });
        }
        if (apiFoodData.status_verbose === "no_nutrition") {
            return res.json({ status: "success", message: "Product found but nutrition information is missing", status_code: "no_nutrition" });
        }

        // 5. Atomic Upsert to save the new item
        food = await BarcodeFood.findOneAndUpdate(
            { barcode }, 
            {
                barcode,
                data: apiFoodData,
                verified: true,
                ownerId: userId
            },
            { upsert: true, new: true }
        );
        console.log("returning ", food.data);
        res.json({ status: "success", food: {id: generateUniqueId(), ...food.data} });

    } catch (err) {
        console.error("Barcode Error:", err);
        res.status(500).json({ status: "error", message: "Server error" });
    }
});


router.post('/setaiprofile', authToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        
        if (!user) return res.json({ status: "error", message: "User not found" });

        const  { goals, experience, limitations } = req.body;
        await User.findByIdAndUpdate(req.userId, {
            $set: {
                'extraDetails.aiProfile': { goals, experience, limitations }
            }
        });
        res.json({status: "success"});
    } catch(err) {
        console.error(err);
        res.json({ status: "error", message: "Internal server error" });
    }
});

module.exports = router;