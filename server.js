const express = require('express');
const app = express();
const socketio = require('socket.io');
const authToken = require("./util/authToken");


// Imports
require('dotenv').config({quiet: true});
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const mongoose = require('mongoose');
const cors = require("cors");
const stripe = require('stripe')(process.env.STRIPE_SECRET);


// VERSION
const VERSION = "1.0.11"; // Not used anymore. Use int VSN
const VSN = 10; 

// Middlewares
app.use(express.urlencoded({ extended: true }));
//app.use(express.json());
app.use(express.static(__dirname + '/client/build'));
app.use(cookieParser());
app.use(cors());

// DB models
const User = require('./models/User');
const Activity = require('./models/Activity');
const setupSocket = require('./socket');
const getUserInfo = require('./util/getUserInfo');
const { normalizeSystemTheme } = require('./util/systemThemes');

const friendIdToInfo = async (ids) => {
    return await Promise.all(ids.map(async f => {
        const friend = await User.findById(f);
        if (!friend) return null;
        return {
            ...getUserInfo(friend, true),
        };
    }));
}

app.post("/webhook", express.raw({ type: "application/json" }), async (req, res) => {
  let data;
  let eventType;
  // Check if webhook signing is configured.
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (webhookSecret) {
    // Retrieve the event by verifying the signature using the raw body and secret.
    let event;
    let signature = req.headers["stripe-signature"];

    try {
      event = stripe.webhooks.constructEvent(
        req.body,
        signature,
        webhookSecret
      );
    } catch (err) {
      console.log(`Webhook signature verification failed.`);
      return res.sendStatus(400);
    }
    // Extract the object from the event.
    data = event.data;
    eventType = event.type;
  } else {
    // Webhook signing is recommended, but if the secret is not configured in `config.js`,
    // retrieve the event data directly from the request body.
    data = req.body.data;
    eventType = req.body.type;
  }

  switch (eventType) {
    case 'checkout.session.completed':
        // Payment is successful and the subscription is created.
        // You should provision the subscription and save the customer ID to your database.
        console.log("payment complete");
        const session = data.object;
        // 1. Get the user's ID (usually passed via client_reference_id or metadata)
        const userId = session.metadata.userId; 
        
        // 2. Get the Stripe data
        const stripeCustomerId = session.customer;
        const subscriptionId = session.subscription;

        // 3. Update your MongoDB
        const user = await User.findById(userId);
        if (!user.premiumSubscription) user.premiumSubscription = {service: "stripe", stripe: {customerId: "", subscriptionId: "",}, apple: {}, google: {}};
        user.premiumSubscription.service = 'stripe';
        user.premiumSubscription['stripe'].customerId = stripeCustomerId;
        user.premiumSubscription['stripe'].subscriptionId = subscriptionId;
        user.markModified("premiumSubscription");
        user.premium = true;
        user.markModified("premium");
        await user.save();

        console.log(`Provisioned subscription for ${user.username}`);
        break;
    case 'customer.subscription.deleted':
        const subscription = data.object;7
        const user2 = await User.findOne({
            "premiumSubscription.stripe.customerId": subscription.customer
        });
        if (!user2) {
            console.log("User not found with cus_id ", subscription.customer);
            break;
        };
        user2.premium = false;
        user2.premiumSubscription.stripe.subscriptionId = null;
        user2.markModified("premium");
        user2.markModified("premiumSubscription");
        await user2.save();
        
        break;
    case 'invoice.paid':
      // Continue to provision the subscription as payments continue to be made.
      // Store the status in your database and check when a user accesses your service.
      // This approach helps you avoid hitting rate limits.
      break;
    case 'invoice.payment_failed':
      // The payment failed or the customer doesn't have a valid payment method.
      // The subscription becomes past_due. Notify your customer and send them to the
      // customer portal to update their payment information.
      break;
    default:
      // Unhandled event type
  }

  res.sendStatus(200);
});

app.post("/revenuecat-webhook", express.json(), async (req, res) => {
    // 1. Security: Check the Authorization header
    // You set this 'Auth Header' string in your RevenueCat Dashboard -> Integrations -> Webhooks
    const authHeader = req.headers['authorization'];
    if (authHeader !== `Bearer ${process.env.REVENUECAT_WEBHOOK_AUTH_TOKEN}`) {
        return res.status(401).send("Unauthorized");
    }

    const { event } = req.body;
    const eventType = event.type;
    const appUserId = event.app_user_id; // This is the ID you pass to RC in your frontend
    const productId = event.product_id;

    try {
        const user = await User.findById(appUserId);
        if (!user) {
            console.log(`User ${appUserId} not found in DB`);
            return res.sendStatus(200); // Return 200 so RC doesn't retry infinitely
        }

        switch (eventType) {
            case 'INITIAL_PURCHASE':
            case 'RENEWAL':
                // Grant or refresh access
                console.log(`Granting access: ${eventType} for ${user.username}`);
                
                user.premium = true;
                if (!user.premiumSubscription) {
                    user.premiumSubscription = {...user.premiumSubscription, service: "revenuecat", };
                }
                
                user.premiumSubscription.service = 'revenuecat';
                // Store store-specific info if you want (e.g., event.store)
                user.markModified("premiumSubscription");
                await user.save();

                if (eventType === 'INITIAL_PURCHASE') {
                    //notify owner
                    sendOwnerNotification(user.username);
                }

                break;

            case 'EXPIRATION':
                // Access lost (either cancelled and time ran out, or billing failed)
                console.log(`Removing access: ${eventType} for ${user.username}`);
                
                user.premium = false;
                user.markModified("premium");
                await user.save();
                break;

            case 'CANCELLATION':
                // Note: RevenueCat sends CANCELLATION when a user turns off auto-renew.
                // They usually STILL HAVE ACCESS until the EXPIRATION event fires.
                // Most devs just log this and wait for 'EXPIRATION' to actually revoke access.
                console.log(`User ${user.username} turned off auto-renew.`);
                break;

            default:
                console.log(`Unhandled RevenueCat event: ${eventType}`);
        }

        res.sendStatus(200);
    } catch (err) {
        console.error("RevenueCat Webhook Error:", err);
        res.sendStatus(500);
    }
});


app.use(express.json({limit: '50mb'}));



// Main route
app.get('/', (req, res) => {
    res.sendFile(__dirname + '/client/build/index.html');
});
app.get('/admin', (req, res) => {
    res.sendFile(__dirname + '/client/build/index.html');
});
app.get('/dashboard', (req, res) => {
    res.sendFile(__dirname + '/client/build/index.html');
});
app.get('/login', (req, res) => {
    if (!req.query['auth']) {
        return res.sendFile(__dirname + '/client/build/index.html');
    }
    
    let userId;
    const token = req.query['auth'];
    jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
        if (err) return res.json({status: "error", message: "Auth error!"});
        userId = user.userId;
    });

    res.cookie('auth-token', token);
    res.redirect('/dashboard');
    
});
app.get('/privacypolicy', (req, res) => {
    res.sendFile(__dirname + '/client/build/privacypolicy.html');
});

const dashboardRoute = require('./routes/dashboard');
app.use('/dashboard', dashboardRoute);

const loginRoute = require('./routes/login');
app.use('/login', loginRoute);

const adminRoute = require('./routes/admin');
app.use('/admin', adminRoute);

const aiRoute = require('./routes/ai');
app.use('/ai', aiRoute);

const stripeRoute = require('./routes/stripe');
const { sendOwnerNotification } = require('./util/sendEmail');
const { sendNotification, requestSendPushNotification } = require('./util/sendNotification');
app.use('/stripe', stripeRoute);

// Get necesasry user info from db when authenticating
app.post('/auth', authToken, async (req, res) => {

    try {
        const u = await User.findOne({_id: req.userId});
        if (!u) {
            return res.json({status: 'error', message: 'Bad authentication!'})
        };
        
        // GET NOTIFICATIONS - coming soon - Be sure to get the ids of the user from notification model, and use the friends info to fill calculated below

        // Change ararys of id's to id's and the name and data needed to show profile like stats
        // friends = [id, id, id] -> [{id: 32423423, username: "DCmax1k", TODO: pastWorkoutsLength, favoriteExercise, longestWorkoutStreak, }];
        const newFriends = await friendIdToInfo(u.friends);
        const user = JSON.parse(JSON.stringify(u));

        // Modify user before sending back
        user.friends = newFriends.filter(f => f !== null);
        user.password = '';
        user.verifyEmailCode = '';

        // Get all recent activity from Activity modal, if user is in the sharedTo array
        
        // const recentActivity = [
        //     {
        //         ...rawActivityFromDb,
        //         // Added dynamically
        //         peopleDetails: {userId1: {username, usernameDecoration, premium, profileImg}}, // includes sender
        //     }
        // ];

        const rawRecentActivity = await Activity.find({people: req.userId})
        .sort({ timestamp: -1, _id: -1 })
        .limit(10);
        // For optimization, save people that have already been searched when going thru people in activity
        const allPeopleDetails = {};

        const recentActivity = await Promise.all(rawRecentActivity.map(async ac => {
            const act = ac.toObject();
            const peopleDetails = {};
            await Promise.all(act.people.map(async pId => {
                if (peopleDetails[pId]) return;
                if (allPeopleDetails[pId]) return peopleDetails[pId] = allPeopleDetails[pId];
                const p = await User.findById(pId);
                if (!p) return;
                // const pInfo = {
                //     userId: pId,
                //     username: p.username,
                //     usernameDecoration: p.usernameDecoration,
                //     premium: p.premium,
                //     profileImg: p.profileImg,
                // }; 
                const pInfo = {...getUserInfo(p), userId: pId};
                peopleDetails[pId] = pInfo;
                allPeopleDetails[pId] = pInfo;
            }));

            return {
                ...act,
                peopleDetails,
            }
        }));

        // Check AI usage and credits
        const now = new Date();
        const todayStr = now.toISOString().split('T')[0];
        if (!u.extraDetails) u.extraDetails = {};
        if (!u.extraDetails.ai) u.extraDetails.ai = {};
        if (!u.extraDetails.preferences) u.extraDetails.preferences = {};
        let aiCreditsChanged = false;
        const normalizedSystemTheme = normalizeSystemTheme(
            u.extraDetails.preferences.systemTheme,
            u.premium
        );
        if (u.extraDetails.preferences.systemTheme !== normalizedSystemTheme) {
            u.extraDetails.preferences.systemTheme = normalizedSystemTheme;
            aiCreditsChanged = true;
        }
        const aiImageUsage = u.extraDetails.ai.image ?? {credits: 10, lastReset: now.getTime(), used: 0};
        const lastResetDateImage = new Date(aiImageUsage.lastReset).toISOString().split('T')[0];
        // Reset AI image credits
        if (u.premium && todayStr !== lastResetDateImage) {
            //console.log("Resetting credits");
            aiImageUsage.credits = 10;
            aiImageUsage.lastReset = now.getTime();
            u.extraDetails.ai.image = aiImageUsage;
            aiCreditsChanged = true;
        }
        // Reset AI food text credits
        const aiFoodText = u.extraDetails.ai.foodText ?? {credits: 30, lastReset: now.getTime(), used: 0};
        const lastResetDateFoodText = new Date(aiFoodText.lastReset).toISOString().split('T')[0];
        if (u.premium && todayStr !== lastResetDateFoodText) {
            aiFoodText.credits = 30;
            aiFoodText.lastReset = now.getTime();
            u.extraDetails.ai.foodText = aiFoodText;
            aiCreditsChanged = true;
        }
        // Reset AI workout helper credits
        const storedWorkoutUsage = u.extraDetails.ai.aiWorkoutHelper ?? {};
        const aiWorkoutHelper = {
            credits: Number.isFinite(Number(storedWorkoutUsage.credits)) ? Number(storedWorkoutUsage.credits) : 10,
            lastReset: Number.isFinite(Number(storedWorkoutUsage.lastReset)) ? Number(storedWorkoutUsage.lastReset) : now.getTime(),
            used: Number.isFinite(Number(storedWorkoutUsage.used)) ? Number(storedWorkoutUsage.used) : 0,
        };
        const lastResetDateWorkoutHelper = new Date(aiWorkoutHelper.lastReset).toISOString().split('T')[0];
        if (u.premium && todayStr !== lastResetDateWorkoutHelper) {
            aiWorkoutHelper.credits = 10;
            aiWorkoutHelper.lastReset = now.getTime();
            u.extraDetails.ai.aiWorkoutHelper = aiWorkoutHelper;
            aiCreditsChanged = true;
        } else if (!u.extraDetails.ai.aiWorkoutHelper) {
            u.extraDetails.ai.aiWorkoutHelper = aiWorkoutHelper;
            aiCreditsChanged = true;
        }
        if (aiCreditsChanged) {
            u.markModified("extraDetails");
            await u.save();
        }
        user.extraDetails = JSON.parse(JSON.stringify(u.extraDetails));

        const userInfo = {
            recentActivity,
            dbId: req.userId,
            pushTokens: user.pushTokens,
            username: user.username,
            name: user.name,
            email: user.email,
            rank: user.rank,
            premium: user.premium,
            friendRequests: user.friendRequests,
            friendsAdded: user.friendsAdded,
            friends: user.friends,
            subscriptions: user.subscriptions,
            profileImg: user.profileImg,
            trouble: user.trouble,
            googleId: user.googleId,
            appleId: user.appleId,
            facebookId: user.facebookId,
            usernameDecoration: user.usernameDecoration,
            extraDetails: user.extraDetails,
            premiumSubscription: user.premiumSubscription,
        }

        

        // Testing functions - Fake delay, or error status
        //await new Promise(resolve => setTimeout(resolve, 5000));
        //return res.json({status: 'error', message: "Testing error message that is super long to test the alert notification that I made yesterday!"});
        const sixMonthsAgo = new Date(now);
        const cutoffDay = now.getDate();
        sixMonthsAgo.setDate(1);
        sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
        sixMonthsAgo.setDate(Math.min(
            cutoffDay,
            new Date(sixMonthsAgo.getFullYear(), sixMonthsAgo.getMonth() + 1, 0).getDate()
        ));
        sixMonthsAgo.setHours(0, 0, 0, 0);

        const consumedMeals = Object.fromEntries(
            Object.entries(user.consumedMeals || {}).filter(([dateKey]) => {
                const match = /^(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])\/(\d{4})$/.exec(dateKey);
                if (!match) return false;
                const [, month, day, year] = match;
                const date = new Date(Number(year), Number(month) - 1, Number(day));
                return date.getFullYear() === Number(year)
                    && date.getMonth() === Number(month) - 1
                    && date.getDate() === Number(day)
                    && date >= sixMonthsAgo
                    && date <= now;
            })
        );
        const completedExercises = Object.fromEntries(
            Object.entries(user.completedExercises || {})
                .map(([exerciseId, entries]) => [
                    exerciseId,
                    (Array.isArray(entries) ? entries : []).filter(exercise =>
                        Number.isFinite(exercise?.date)
                        && exercise.date >= sixMonthsAgo.getTime()
                        && exercise.date <= now.getTime()
                    ),
                ])
                .filter(([, entries]) => entries.length > 0)
        );
        const fullLocalUser = {
            recentActivity,
            ...{
                ...user,
                pastWorkouts: user.pastWorkouts.slice(0, 50),
                consumedMeals,
                completedExercises,
            },
            tracking: {
                ...user.tracking,
                visibleWidgets: user.tracking?.visibleWidgets ?? ["nutrition"],
            },
        };
        // console.log('successfully returning');
        return res.json({
            status: 'success',
            userInfo, 
            fullLocalUser,
            version: VERSION, // Not used anymore
            vsn: VSN,
        });
    } catch(err) {
        console.error(err);
    }
});

app.get("/setusers", authToken, async (req, res) => {
    try {
        const admin = await User.findById(req.userId);
        if (!admin || admin.rank !== "admin") return res.json({ status: "error" });

        // Update all users: set user.extraDetails.preferences to some value
        // const result = await User.updateMany(
            
        // );

        res.json({
            status: "ok",
            message: `Updated ${result.modifiedCount} users.`
        });

    } catch (err) {
        console.error(err);
        res.status(500).json({ status: "error", message: "Internal Server Error" });
    }
});

app.post("/checkping", (req, res) => {
    return res.json({status: "success"});
});

app.get('/health', (req, res) => {
  // Check if the system is under heavy load
  const memoryUsage = process.memoryUsage().heapUsed / 1024 / 1024;
  
  res.status(200).json({
    status: 'healthy',
    memory: `${Math.round(memoryUsage)}MB`,
    uptime: `${Math.round(process.uptime())}s`
  });
});

app.post('/save-push-token', authToken, async (req, res) => {
    const { pushToken, deviceInfo, active} = req.body;
    if (!pushToken) {
        return res.status(400).json({ status: "error", message: "Push token is required" });
    }
    try {
        const user = await User.findById(req.userId);
        if (!user) {
            return res.status(404).json({ status: "error", message: "User not found" });
        }
        if (user.pushTokens.some(pt => pt.token === pushToken && pt.active === active)) {
            // console.log("Push token already saved for user with same active status: ", pushToken);
            return res.json({ status: "success", message: "Push token already saved" });
        } else if (user.pushTokens.some(pt => pt.token === pushToken && pt.active !== active)) {
            user.pushTokens = user.pushTokens.map(pt => {
                if (pt.token === pushToken) {
                    return { token: pushToken, active, deviceInfo };
                }
                return pt;
            });
            await user.save();
            // console.log("Set push token active for user to: ", active);
            return res.json({ status: "success", message: "Push token re-activated successfully" });
        }
        console.log("Saving new push token for user: ", user.username, pushToken);
        user.pushTokens.push({ token: pushToken, active, deviceInfo });
        await user.save();
        res.json({ status: "success", message: "Push token saved successfully" });
    }
    catch (err) {
        console.error(err);
        res.status(500).json({ status: "error", message: "Internal Server Error" });
    }
});

// app.get('/setcompletedexercises', authToken, async (req, res) => {
//     const allUsers = await User.find();
//     await Promise.all(allUsers.map(async u => {
//         const allCompleted = {};
//         u.pastWorkouts.forEach(pw => {
//             pw.exercises.forEach(ex => {
//                 if (allCompleted[ex.id]) {
//                 allCompleted[ex.id].push(ex);
//             } else {
//                 allCompleted[ex.id] = [ex];
//             }
//             })
//         });
//         await User.findByIdAndUpdate(u._id, {completedExercises: allCompleted})
//     }));
//     res.json({"status": "success"});
// })
//sendNotification("ExponentPushToken[odAI9NHMeQD0ZuleqKSefG]", "Test Notification", "This is a test notification from the backend!", "Extra data goes here!");
//requestSendPushNotification([{token: "ExponentPushToken[odAI9NHMeQD0ZuleqKSefG]", active: false, deviceInfo: null}], "Test Notification", "This is a test notification from the backend!", "Extra data goes here!");

mongoose.connect(process.env.MONGODB_URI).then(() => {
    console.log('Connected to MongoDB');
    const server = app.listen(process.env.PORT || 3003, () => {
        console.log('Serving on port 3003...');
    });

    const io = socketio(server, {
        cors: {
            origin: '*',
        }
    });
    setupSocket(io);
});